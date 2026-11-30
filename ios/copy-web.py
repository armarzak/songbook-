#!/usr/bin/env python3
"""Copy only reviewed public runtime assets; never copy a repository tree wholesale."""
import os, shutil, pathlib
repo = pathlib.Path(os.environ['SRCROOT']).parent.resolve()
dest = pathlib.Path(os.environ['TARGET_BUILD_DIR']) / os.environ['UNLOCALIZED_RESOURCES_FOLDER_PATH'] / 'Web'
if dest.exists(): shutil.rmtree(dest)
dest.mkdir(parents=True)
files = (repo/'ios/web-resources.txt').read_text().splitlines()
allowed = {'.js','.css','.html','.json','.png','.jpg','.jpeg','.svg','.mp3','.m4a','.wav','.woff','.woff2','.ttf','.otf','.sf2','.wasm','.txt','.md'}
total = 0
for entry in files:
    source = repo/entry
    candidates = sorted(source.rglob('*')) if source.is_dir() else [source]
    for item in candidates:
        rel = item.relative_to(repo)
        if item.is_symlink() or any(p.startswith('.') for p in rel.parts): raise SystemExit('Refusing hidden/symlink runtime asset')
        if item.is_dir(): continue
        if item.suffix.lower() not in allowed: continue
        if item.stat().st_size > 100_000_000: raise SystemExit('Runtime asset too large')
        target = dest/rel; target.parent.mkdir(parents=True,exist_ok=True); shutil.copyfile(item,target)
        total += item.stat().st_size
print('Bundled reviewed public web assets:', total, 'bytes')
