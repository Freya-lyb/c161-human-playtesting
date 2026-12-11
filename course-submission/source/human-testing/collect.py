#!/usr/bin/env python3
"""Merge genuine returned participant CSVs; no network, no invented rows."""
import argparse
import csv
from datetime import datetime
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
def validate_scores(row):
    metrics=['engagement','functionality','willingness_to_continue']
    scores=[int(row[k]) for k in metrics]
    assert all(1<=s<=10 for s in scores) and int(row['total_score'])==sum(scores)
    assert all(row[k+'_reason'].strip() for k in metrics)
def register_completed(completed,key,attempt_id):
    if key in completed:assert completed[key]==attempt_id,'Conflicting completed attempts; do not choose by score'
    completed[key]=attempt_id
def combine(paths,plan):
    planhash=hashlib.sha256(json.dumps(plan,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    expected={(r['participant_id'],r['condition_id']):r for r in plan['rows']}
    attempts={};completed={};duplicates=0
    for path in paths:
        with Path(path).open(encoding='utf-8-sig',newline='') as f:
            incoming=[]
            for row in csv.DictReader(f):
                assert row.get('data_kind')=='human' and str(row.get('schema_version'))=='2','Engineering QA / wrong schema is not Human data'
                history=json.loads(row.get('prior_attempts_json') or '[]')
                assert isinstance(history,list)
                for prior in history:
                    assert prior['participant_id']==row['participant_id'] and prior['condition_id']==row['condition_id'] and prior['status']=='interrupted'
                incoming.extend(history);incoming.append(row)
            for row in incoming:
                assert row.get('data_kind')=='human' and str(row.get('schema_version'))=='2'
                assert row['study_id']==plan['study_id'] and row['assignment_hash']==planhash,'Wrong study / schedule'
                key=(row['participant_id'],row['condition_id']);source=expected.get(key)
                assert source,'Unknown Participant or condition; Preview data is not accepted'
                for field in ['game','version_code','global_order','game_order','version_order']:
                    assert str(row[field])==str(source[field]),'Assignment / order mismatch'
                first=next(r['version_code'] for r in plan['rows'] if r['participant_id']==source['participant_id'] and r['game']==source['game'] and r['version_order']==1)
                assert row['first_version_code']==first,'First-version metadata mismatch'
                assert row['trial_id']==f'{row["participant_id"]}-{source["global_order"]}'
                assert row['attempt_id'] and row['status'] in ['completed','interrupted']
                start=datetime.fromisoformat(row['start_utc'].replace('Z','+00:00'));end=datetime.fromisoformat(row['end_utc'].replace('Z','+00:00'))
                assert end>=start and float(row['duration_seconds'])>=0
                if row['status']=='completed':
                    assert str(row.get('played_confirmation')).lower()=='true' and int(row['action_count'])>=1,'Missing genuine-play confirmation or observed input'
                    validate_scores(row)
                    assert row['stop_reason'] in ['goal_completed','out_of_moves','game_over','action_cap','time_cap','participant_stopped','technical_issue']
                    register_completed(completed,key,row['attempt_id'])
                else:assert all(not row.get(k) for k in ['engagement','functionality','willingness_to_continue','total_score']),'Interrupted attempt must not be fabricated as a rating'
                if row['attempt_id'] in attempts:
                    assert attempts[row['attempt_id']]==row,'Changed duplicate export'
                    duplicates+=1
                else:attempts[row['attempt_id']]=row
    out=[]
    for row in attempts.values():
        source=expected[(row['participant_id'],row['condition_id'])]
        out.append({**row,'version':source['version'],'first_version':source['first_version'],'rater_type':'human',
                    **{m+'_justification':row.get(m+'_reason','') for m in ['engagement','functionality','willingness_to_continue']}})
    out.sort(key=lambda r:(r['participant_id'],int(r['global_order']),r['start_utc']))
    return out,completed,duplicates
def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('files',nargs='+');parser.add_argument('--allow-partial',action='store_true');parser.add_argument('--out',default='data/human/merged.csv');args=parser.parse_args()
    plan=json.loads((ROOT/'human-testing/assignment-plan.json').read_text())
    rows,completed,duplicates=combine(args.files,plan)
    assert rows,'No participant records supplied'
    if not args.allow_partial:assert len(completed)==48,'Expected 48 completed conditions. Use --allow-partial only for an explicitly partial dataset.'
    clean=[r for r in rows if r['status']=='completed']
    assert clean,'No completed ratings to export; retain interrupted attempts locally and contact the organizer'
    if not args.allow_partial:
        for game in ['water-sort','gem-match','2048','sokoban']:
            first=[r for r in clean if r['game']==game and int(r['version_order'])==1]
            assert len(first)==6 and sum(r['version']=='original' for r in first)==3,'Human order balance is not 3/3'
    output=(ROOT/args.out).resolve();assert output.is_relative_to(ROOT/'data/human'),'Human records must stay under private data/human/'
    assert not output.exists(),'Refuse to overwrite an existing merged dataset; choose a new --out filename'
    history_file=output.with_name(output.stem+'-attempts.json');assert not history_file.exists(),'Attempt archive already exists'
    output.parent.mkdir(parents=True,exist_ok=True)
    with output.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(clean[0]));w.writeheader();w.writerows(clean)
    history_file.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'output':str(output),'attempt_archive':str(history_file),'attempts_retained':len(rows),'completed_conditions':len(completed),'exact_duplicates_coalesced':duplicates}))
if __name__=='__main__':main()
