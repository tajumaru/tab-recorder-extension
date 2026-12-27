"""Local conversion for review recordings. No network services or uploads."""
import argparse
import base64
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import time
import uuid


def find_ffmpeg():
    binary = shutil.which('ffmpeg')
    if binary:
        return binary
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        pass
    portable = Path(__file__).resolve().parent.parent / 'review-tools/ffmpeg.exe'
    if portable.is_file():
        expected = '3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec'
        with portable.open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() == expected:
                return str(portable)
    raise SystemExit('FFmpeg が必要です。python -m pip install imageio-ffmpeg')


def run(binary, *args):
    result = subprocess.run([binary, '-nostdin', '-hide_banner', '-protocol_whitelist',
                             'file', *map(str, args)], capture_output=True,
                            encoding='utf-8', errors='replace')
    if result.returncode:
        raise RuntimeError(result.stderr[-1200:])
    return result.stderr


def seconds(timestamp):
    h, m, s = timestamp.split(':')
    return int(h) * 3600 + int(m) * 60 + float(s)


def marker_lines(source):
    with source.open('rb') as f:
        length = f.seek(0, 2)
        if length >= 17:
            f.seek(-12, 2)
            size = int.from_bytes(f.read(4), 'big')
            if f.read(8) == b'TABMARK1' and size <= min(length - 17, 16_000_000):
                f.seek(-17 - size, 2)
                if f.read(5) == b'\xec' + (0x10000000 + size + 12).to_bytes(4, 'big'):
                    return f.read(size).decode('utf-8-sig', errors='replace').splitlines()
    sidecar = source.with_suffix('.txt')
    if sidecar.is_file() and not sidecar.is_symlink() and sidecar.stat().st_size < 1000000:
        return sidecar.read_text(encoding='utf-8-sig', errors='replace').splitlines()
    return []


def side_bars(source, binary):
    # Measure each source frame. Keep the full width on uncertain or asymmetric edges.
    log = run(binary, '-nostats', '-f', 'matroska', '-i', source, '-an',
              '-vf', 'cropdetect=limit=19:round=2:reset=1:skip=0', '-f', 'null', '-')
    size = re.search(r'Video: .*?\b(\d{2,5})x(\d{2,5})\b', log)
    edges = re.findall(r'x1:(-?\d+) x2:(-?\d+) y1:(-?\d+) y2:(-?\d+)', log)
    if not size or len(edges) < 3:
        return 0, 0
    width, height = map(int, size.groups())
    margins = []
    for edge in edges:
        x1, x2, y1, y2 = map(int, edge)
        left, right = x1, width - 1 - x2
        if (y1 > 2 or y2 < height - 3 or min(left, right) < 4 or
                max(left, right) > width * .15 or abs(left - right) > 4):
            return 0, 0
        margins.append((left, right))
    if any(max(values) - min(values) > 4 for values in zip(*margins)):
        return 0, 0
    return tuple(min(values) // 2 * 2 for values in zip(*margins))


def contact_sheet(source, video, binary, duration, black):
    points = [(0, '冒頭'), (max(0, duration - .15), '末尾')]
    for line in marker_lines(source):
        match = re.fullmatch(r'([0-9]{2,3}:[0-5]\d:[0-5]\d\.\d{3})\t(画像エラー \d+件|マーカー \d+)', line)
        if match:
            points.append((seconds(match[1]), match[2]))
    points += [(float(a), '黒画面候補') for a, _ in black]
    pages = ['<!doctype html><html lang="ja"><meta charset="utf-8">',
             '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">',
             '<title>撮り直し確認</title><style>body{font:16px system-ui;margin:4%;background:#fafafa;color:#132638}'
             'section{display:flex;gap:1%}figure{width:32%;margin:0}img{width:100%}</style>',
             '<h1>撮り直し確認</h1><p>画面全体の静止画です。時刻は動画の先頭からの秒数です。提出用の動画だけを共有してください。</p>']
    if len(points) > 40:
        pages.append('<p>確認箇所が多いため、冒頭・末尾を含む40件まで表示します。</p>')
    cache = {}
    for at, note in sorted(points[:40]):
        pages.append(f'<h2>{note}　{at:.2f}秒</h2><section>')
        for delta in (-1, 0, 1):
            t = max(0, min(duration - .1, at + delta))
            # Audio can outlast the video. Seek slightly earlier if no frame exists.
            for attempt in range(5):
                if t in cache:
                    break
                data = subprocess.check_output([binary, '-nostdin', '-v', 'error', '-ss', str(t),
                    '-i', str(video), '-frames:v', '1', '-vf', r'scale=min(480\,iw):-2',
                    '-c:v', 'png', '-f', 'image2pipe', '-'])
                if data or not t or attempt == 4:
                    cache[t] = base64.b64encode(data).decode('ascii')
                    break
                t = max(0, t - .25 * 2**attempt)
            pages.append(f'<figure><img alt="画像なし" src="data:image/png;base64,{cache[t]}">'
                         f'<figcaption>{t:.2f}秒</figcaption></figure>')
        pages.append('</section>')
    path = video.with_name(video.stem + '-check.html')
    with path.open('x', encoding='utf-8') as out:
        out.write('\n'.join(pages) + '</html>')


def convert(source, binary):
    source = source.resolve(strict=True)
    if source.suffix.lower() != '.webm' or not source.is_file():
        raise ValueError('WebMファイルを指定してください')
    folder = source.parent / 'Review'
    folder.mkdir(exist_ok=True)
    video = folder / (source.stem + '.mp4')
    report = folder / (source.stem + '-report.txt')
    if video.exists() or report.exists() or (folder / (source.stem + '-check.html')).exists():
        raise FileExistsError('同名の出力があります。上書きしません。')
    temp = folder / (uuid.uuid4().hex + '.mp4')
    try:
        left, right = side_bars(source, binary)
        crop = f'crop=iw-{left + right}:ih:{left}:0,' if left else ''
        run(binary, '-v', 'error', '-xerror', '-f', 'matroska', '-i', source,
            '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
            '-vf', crop + 'fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p',
            '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '18',
            '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-n', temp)
        log = run(binary, '-nostats', '-xerror', '-i', temp, '-map', '0:v:0',
                  '-map', '0:a:0?', '-vf', 'blackdetect=d=1:pic_th=0.98',
                  '-f', 'null', '-')
        duration = re.search(r'Duration: (\d+:\d+:\d+\.\d+)', log)
        size = re.search(r'Video: h264.*?\b(\d{2,5}x\d{2,5})\b', log)
        if not duration or not size or duration[1] == '00:00:00.00':
            raise ValueError('映像の長さ・解像度を確認できません')
        black = re.findall(r'black_start:([\d.]+) black_end:([\d.]+)', log)
        lines = ['審査用動画の検査結果', 'MP4の全体再生検査に成功',
                 '長さ ' + duration[1], '解像度 ' + size[1],
                 f'黒帯の除去 左{left}px・右{right}px（拡大なし）',
                 f'マーカー・画像エラー記録 {len(marker_lines(source))}件',
                 f'容量 {temp.stat().st_size / 1048576:.2f} MiB',
                 '音声トラック ' + ('あり' if 'Audio: aac' in log else 'なし'),
                 f'1秒以上の黒画面候補 {len(black)}件']
        lines.extend(f'  {start}秒 ～ {end}秒' for start, end in black)
        lines.append('提出前に個人情報、画像、冒頭と末尾、音声を目視・試聴で確認してください。')
        with report.open('x', encoding='utf-8-sig') as out:
            out.write('\n'.join(lines))
        temp.rename(video)
        contact_sheet(source, video, binary, seconds(duration[1]), black)
        print(video, flush=True)
    finally:
        temp.unlink(missing_ok=True)


def watch(folder, binary):
    if not folder.is_dir():
        raise SystemExit('ダウンロード先を確認してください')
    name = re.compile(r'rec-\d{8}-\d{6}-(?:review|rehearsal)(?: \(\d+\))?\.webm')
    def files():
        return {p for p in folder.glob('rec-*.webm') if name.fullmatch(p.name)}
    seen = files()
    sizes = {}
    deadline = time.monotonic() + 7200
    print('新しい審査用録画を2時間待ちます。終了は Ctrl+C', flush=True)
    while time.monotonic() < deadline:
        time.sleep(2)
        for p in files() - seen:
            try:
                if p.is_symlink() or not p.is_file():
                    continue
                size = p.stat().st_size
                if sizes.get(p) != size:
                    sizes[p] = size
                    continue
                seen.add(p)
                convert(p, binary)
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
                print('変換失敗', p.name, error, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('file', nargs='?', type=Path)
    parser.add_argument('--folder', type=Path, default=Path.home() / 'Downloads')
    args = parser.parse_args()
    tool = find_ffmpeg()
    if args.file:
        convert(args.file, tool)
    else:
        watch(args.folder, tool)
