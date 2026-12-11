#!/usr/bin/env python3
"""Restore losslessly packaged raw Sokoban assets; never overwrite modified files."""
import hashlib,json,zipfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def main():
 assets=ROOT/'assets';manifest=json.loads((assets/'sokoban-raw-puzzles-manifest.json').read_text());archive=assets/'sokoban-raw-puzzles.zip'
 assert hashlib.sha256(archive.read_bytes()).hexdigest()==manifest['archive_sha256'],'Archive changed'
 writes=[]
 with zipfile.ZipFile(archive) as z:
  assert set(z.namelist())=={r['name'] for r in manifest['files']}
  for item in manifest['files']:
   name=item['name'];assert Path(name).name==name and name not in ['.','..']
   data=z.read(name);assert len(data)==item['bytes'] and hashlib.sha256(data).hexdigest()==item['sha256']
   for variant in ['original','modified']:
    path=ROOT/'games/sokoban'/variant/'puzzles/xsb'/name
    if path.exists():assert path.is_file() and path.read_bytes()==data,'Existing asset differs; preserve and reconcile it'
    else:writes.append((path,data))
  for path,data in writes:path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
 print(json.dumps({'raw_files_verified':len(manifest['files'])*2,'files_restored':len(writes),'variants':['original','modified'],'runtime_game_code_changed':False}))
if __name__=='__main__':main()
