#!/usr/bin/env python3
"""Recreate the build module from verified upstream source and isolated fixes."""
import shutil
import subprocess
from pathlib import Path
root = Path(__file__).resolve().parents[1]
subprocess.run(['python3', str(root / 'scripts/verify_torrserver.py')], check=True)
subprocess.run(['python3', str(root / 'scripts/prepare_torrent_client.py')], check=True)
target = root / 'torrent/patched'
if target.exists():
    shutil.rmtree(target)
shutil.copytree(root / 'torrent/upstream', target)
for patch in sorted((root / 'torrent/patches').glob('*.patch')):
    subprocess.run(['git', 'apply', '--directory=torrent/patched', str(patch)], cwd=root, check=True)
print('Prepared TorrServer build module with documented synchronization fixes')
