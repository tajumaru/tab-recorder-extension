"""Local conversion for review recordings. No network services or uploads."""
import argparse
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


def convert(source, binary):
    source = source.resolve(strict=True)
    if source.suffix.lower() != '.webm' or not source.is_file():
        raise ValueError('WebMファイルを指定してください')
    folder = source.parent / 'Review'
    folder.mkdir(exist_ok=True)
    video = folder / (source.stem + '.mp4')
    report = folder / (source.stem + '-report.txt')
    if video.exists() or report.exists():
        raise FileExistsError('同名の出力があります。上書きしません。')
    temp = folder / (uuid.uuid4().hex + '.mp4')
    try:
        run(binary, '-v', 'error', '-xerror', '-f', 'matroska', '-i', source,
            '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
            '-vf', 'fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p',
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
                 f'容量 {temp.stat().st_size / 1048576:.2f} MiB',
                 '音声トラック ' + ('あり' if 'Audio: aac' in log else 'なし'),
                 f'1秒以上の黒画面候補 {len(black)}件']
        lines.extend(f'  {start}秒 ～ {end}秒' for start, end in black)
        lines.append('提出前に個人情報、画像、冒頭と末尾、音声を目視・試聴で確認してください。')
        with report.open('x', encoding='utf-8-sig') as out:
            out.write('\n'.join(lines))
        temp.rename(video)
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
            except (OSError, ValueError, RuntimeError) as error:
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
