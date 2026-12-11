#!/usr/bin/env python3
"""Build an allowlisted static site. Never edits games/, pushes, or collects ratings."""
import csv
import hashlib
import html
import json
from pathlib import Path
import shutil

ROOT=Path(__file__).resolve().parents[1]
HERE=Path(__file__).resolve().parent
GAMES=['water-sort','gem-match','2048','sokoban']
NAMES={'water-sort':'Water Sort','gem-match':'Gem Match','2048':'2048','sokoban':'Retroban / Sokoban'}
BUDGETS={'water-sort':(40,600,'pour_attempt'),'gem-match':(120,900,'swap_attempt'),'2048':(60,600,'direction_input'),'sokoban':(80,600,'direction_input')}
KEYS={'water-sort':['water_sort_progress_v1','wg_lang'],'gem-match':['match3-best'],
      '2048':['bestScore','bestMoves','gameState','hanazar_achievements','hanazar_stats','hanazar_leaderboard','hanazar_daily','hanazar_theme','hanazar_emoji'],
      'sokoban':['retroban-player-animated','retroban-sound-enabled','retroban-sound-volume']}
def sha(data):return hashlib.sha256(data).hexdigest()
def shuffled(values,seed,tag):
    out=list(values);counter=0
    for i in range(len(out)-1,0,-1):
        bound=i+1;limit=2**32-(2**32%bound)
        while True:
            n=int.from_bytes(hashlib.sha256(f'{seed}|{tag}|{counter}'.encode()).digest()[:4],'big');counter+=1
            if n<limit:break
        j=n%bound;out[i],out[j]=out[j],out[i]
    return out
def assignments(seed):
    participants=[f'P{i:02}' for i in range(1,7)]
    original_first={g:set(shuffled(participants,seed,g+'-version-order')[:3]) for g in GAMES}
    codes={g:dict(zip(shuffled(['original','modified'],seed,g+'-blinding'),['A','B'])) for g in GAMES}
    rows=[]
    for pid in participants:
        for gi,game in enumerate(shuffled(GAMES,seed,pid+'-game-order'),1):
            versions=['original','modified'] if pid in original_first[game] else ['modified','original']
            for vi,version in enumerate(versions,1):
                rows.append({'participant_id':pid,'game':game,'version':version,'version_code':codes[game][version],
                             'first_version':versions[0],'game_order':gi,'version_order':vi,'global_order':(gi-1)*2+vi,
                             'condition_id':game+'-'+codes[game][version]})
    return rows
def main():
    planfile=HERE/'assignment-plan.json'
    assert planfile.exists(),'Locked Assignment is missing. Restore assignment-plan.json; never rerandomize this study.'
    plan=json.loads(planfile.read_text());assert plan['rows']==assignments(plan['seed']), 'Assignment changed; do not rerandomize'
    rows=plan['rows'];assert len(rows)==48
    for game in GAMES:assert sum(r['game']==game and r['version_order']==1 and r['version']=='original' for r in rows)==3
    planhash=sha(json.dumps(plan,sort_keys=True,separators=(',',':')).encode())
    site=HERE/'site'
    if site.exists():shutil.rmtree(site)
    site.mkdir()
    for p in (HERE/'web').iterdir():
        if p.is_file():
            # Publish standard .js module MIME types on Pages; source .mjs remains convenient for Node unit tests.
            if p.suffix=='.mjs':
                text=p.read_text().replace("'./core.mjs'","'./core.js'")
                (site/(p.stem+'.js')).write_text(text)
            else:shutil.copyfile(p,site/p.name)
    (site/'.nojekyll').write_text('')
    baseline=json.loads((ROOT/'data/ai/pilot/phase3a/game-file-hashes.json').read_text())['sha256_by_path']
    assert baseline=={str(p.relative_to(ROOT)):sha(p.read_bytes()) for p in (ROOT/'games').rglob('*') if p.is_file()}, 'Frozen sources changed'
    sources=json.loads((ROOT/'docs/sources.json').read_text())
    bundles={};files={};credits=['<!doctype html><meta charset="utf-8"><title>Sources and licenses</title><h1>Sources and licenses</h1><p>Original instructor-provided projects. All existing copyright, game attribution, fonts and puzzle notices are retained. Site hosting and data collection add no gameplay changes.</p>']
    for game in GAMES:
        for version in ['original','modified']:
            src=ROOT/'games'/game/version
            code=next(r['version_code'] for r in rows if r['game']==game and r['version']==version)
            token='v'+sha((plan['seed']+'|'+game+'|'+version).encode())[:10]
            dest=site/'games'/token;dest.mkdir(parents=True)
            if game=='water-sort':parts=['water-sort','i18n.js','LICENSE']
            elif game=='gem-match':parts=['index.html','style.css','game.js','LICENSE']
            elif game=='2048':parts=['index.html','404.html','manifest.json','sw.js','favicon.ico','apple-touch-icon.png','apple-touch-icon-precomposed.png','meta','style','js','LICENSE.txt']
            else:parts=['index.html','manifest.json','service-worker.js','js','themes','images','fonts','sounds','puzzles/list.txt','puzzles/xsb','puzzles/xsb-concat','LICENSE','README.md']
            for part in parts:
                p=src/part
                if not p.exists():continue
                q=dest/part;q.parent.mkdir(parents=True,exist_ok=True)
                if p.is_dir():shutil.copytree(p,q)
                else:shutil.copyfile(p,q)
            for p in dest.rglob('*'):
                if p.is_file():
                    source=src/p.relative_to(dest);assert p.read_bytes()==source.read_bytes()
                    files[str(p.relative_to(site))]={'source':str(source.relative_to(ROOT)),'sha256':sha(p.read_bytes()),'bytes':p.stat().st_size}
            entry=f'games/{token}/'+('water-sort/?lang=en' if game=='water-sort' else '#collection=LearningSokoban;level=1' if game=='sokoban' else '')
            bundles[(game,code)]=entry
            license='LICENSE.txt' if game=='2048' else 'LICENSE'
            credits.append(f'<h2>{html.escape(NAMES[game])} — Version {code}</h2><p><a href="games/{token}/{license}">Upstream license (unaltered)</a></p>')
    credits.append('<p>Instructor source URLs:</p><ul>'+''.join(f'<li>{html.escape(g)}: <a href="{html.escape(url)}">{html.escape(url)}</a></li>' for g,url in {
        'Water Sort':'https://github.com/mashukui/web-games','Gem Match':'https://github.com/gamelabz/html5-game-match-3',
        '2048':'https://github.com/Hanazar-Games/2048-Original/tree/d5623620faa81a7f11dc92fa1dca235a64e96063','Retroban':'https://github.com/607011/Retroban'}.items())+'</ul>')
    credits.append('<p>Root licenses are MIT. Third-party font/puzzle rights are not independently certified; upstream notices and files are retained. Water Sort optional analytics.js is not distributed, preventing its optional third-party counter from loading. No PWA/offline support is promised.</p>')
    (site/'CREDITS.html').write_text('\n'.join(credits),encoding='utf-8')
    config={'portal_schema_version':2,'study_id':plan['study_id'],'assignment_hash':planhash,'seed_id':sha(plan['seed'].encode()),'participants':{},'games':{}}
    descriptions={'water-sort':'Play the first two levels; stop after level 2, 40 pour attempts, or 10 minutes. 体验初始两关；完成第 2 关、40 次倒水尝试或 10 分钟，任一到达即结束。',
                  'gem-match':'Play one full round until Out of Moves; cap: 120 swap attempts or 15 minutes. Do not restart. 完整玩一局直到 Out of Moves；120 次交换尝试或 15 分钟为安全上限。不要重新开一局。',
                  '2048':'Default 4×4 board; stop after 60 direction inputs or 10 minutes. Refer to the game’s own instructions. 使用默认 4×4；60 次方向输入或 10 分钟，任一到达即结束。请自行查看游戏内说明。',
                  'sokoban':'LearningSokoban level 1 only; stop on completion, 80 direction inputs, or 10 minutes. 固定 LearningSokoban 第 1 关；完成此关、80 次方向输入或 10 分钟，任一到达即结束。'}
    for game in GAMES:
        cap,seconds,unit=BUDGETS[game]
        config['games'][game]={'name':NAMES[game],'instructions':descriptions[game],'max_actions':cap,'max_seconds':seconds,'action_unit':unit,'storage_keys':KEYS[game]}
    for row in rows:
        public={k:v for k,v in row.items() if k not in ['version','first_version']}
        public['first_version_code']=next(r['version_code'] for r in rows if r['participant_id']==row['participant_id'] and r['game']==row['game'] and r['version_order']==1)
        public['entry']=bundles[(row['game'],row['version_code'])]
        config['participants'].setdefault(row['participant_id'],[]).append(public)
    (site/'schedule.json').write_text(json.dumps(config,ensure_ascii=False,indent=2)+'\n')
    with (HERE/'assignment-schedule.csv').open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
    forbidden=['data/','ai-playtesting/','.env','.git/','node_modules/','assignment-plan.json','assignment-schedule.csv']
    for p in site.rglob('*'):
        if not p.is_file():continue
        rel=str(p.relative_to(site));assert not any(rel.startswith(x) for x in forbidden)
    manifest={'assignment_hash':planhash,'game_files_copied_unchanged':len(files),'files':files,
              'total_site_files':sum(p.is_file() for p in site.rglob('*')),'site_bytes':sum(p.stat().st_size for p in site.rglob('*') if p.is_file()),
              'known_hosting_limitations':['Retroban root-absolute Service Worker and PWA manifest URLs do not support project subpaths; online gameplay still uses relative assets.',
                'Upstream Retroban 48/96px icons and complete.mp3 preload are missing; preserved without gameplay fixes.',
                'Water Sort optional analytics.js intentionally absent from public bundle; expected same-origin 404, no external counter is loaded.',
                'All versions share one origin on GitHub Pages; portal clears known per-game storage keys, own-scope workers and own-path cache entries, not a fresh browser profile.',
                'Participants must return downloaded CSVs privately; static hosting does not centrally receive submissions.']}
    (HERE/'release-manifest.private.json').write_text(json.dumps(manifest,indent=2)+'\n')
    inventory=[{'path':str(p.relative_to(site)),'sha256':sha(p.read_bytes())} for p in sorted(site.rglob('*')) if p.is_file()]
    manifest['site_sha256']=sha(json.dumps(inventory,separators=(',',':')).encode())
    (HERE/'release-manifest.private.json').write_text(json.dumps(manifest,indent=2)+'\n')
    freeze=HERE/'portal-freeze.json'
    if freeze.exists():assert json.loads(freeze.read_text())['site_sha256']==manifest['site_sha256'],'Portal frozen: do not change site during Human Testing'
    print(json.dumps({k:v for k,v in manifest.items() if k!='files'}))
if __name__=='__main__':main()
