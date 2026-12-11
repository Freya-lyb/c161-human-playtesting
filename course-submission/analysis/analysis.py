#!/usr/bin/env python3
"""Offline descriptive analysis of the two supplied English submission CSVs.
No API calls, gameplay, significance tests, exclusions from primary results, or random data.
"""
import argparse, csv, json, math, statistics
from collections import Counter
from pathlib import Path

GAMES=['water-sort','gem-match','2048','sokoban']
LABELS=['Water Sort','Gem Match','2048','Sokoban']
METRICS=['engagement','functionality','willingness_to_continue','total_score']

def read(path):
    with path.open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))

def sign(x):return 'increase' if x>1e-10 else 'decrease' if x< -1e-10 else 'no_change'

def calculate(directory):
    human=read(directory/'human_ratings_english.csv');ai=read(directory/'ai_ratings.csv')
    assert len(human)==48 and len(ai)==40
    assert set(r['participant_id'] for r in human)=={f'P{i:02}' for i in range(1,7)}
    assert len({(r['participant_id'],r['game'],r['version']) for r in human})==48
    assert len({r['trial_id'] for r in ai})==40
    assert all(r['model']=='gpt-6.1-sol' and r['provider']=='OpenAI' and r['reasoning_effort']=='medium' for r in ai)
    for rows in [human,ai]:
        for r in rows:
            values=[int(r[m]) for m in METRICS[:3]]
            assert all(1<=v<=10 for v in values) and sum(values)==int(r['total_score'])
            assert r['game'] in GAMES and r['version'] in ['original','modified']
    metadata=json.loads((directory/'experiment_metadata.json').read_text())
    for r in human:
        assert r['version']==metadata['human_version_mapping'][r['game']][r['version_code']]
        assert r['status']=='completed' and r['data_kind']=='human'
        assert r['played_confirmation']=='true' and int(r['action_count'])>=1
    assert len({r['llm_context_id'] for r in ai})==len({r['browser_context_id'] for r in ai})==40
    for r in ai:assert r['version']==metadata['ai_version_mapping'][r['neutral_version_id']]['version']
    result={'method':{'total_score':'Sum of three 1–10 ratings; range 3–30. Descriptive composite, not a validated scale.',
        'sample_sd':'statistics.stdev, n−1 denominator','human_comparison':'Within-participant modified minus original; n=6 matched pairs per game.',
        'ai_comparison':'Difference of independent condition means; n=5 per version, no artificial AI pairing.',
        'inference':'Descriptive only; no hypothesis tests or statistical-significance claims.',
        'figure':'Means only, no error bars; sample SDs and paired differences are provided separately.'},
        'counts':{'human_records':48,'human_ratings':144,'ai_records':40,'ai_ratings':120},
        'groups':[],'differences':[],'human_paired_differences':[],'sensitivity':[]}
    for kind,rows,n in [('Human',human,6),('AI',ai,5)]:
        for game in GAMES:
            for version in ['original','modified']:
                group=[r for r in rows if r['game']==game and r['version']==version];assert len(group)==n
                result['groups'].append({'evaluator':kind,'game':game,'version':version,'n':n,
                    **{m+'_mean':statistics.mean(int(r[m]) for r in group) for m in METRICS},
                    'total_score_sample_sd':statistics.stdev(int(r['total_score']) for r in group)})
    for game in GAMES:
        first=[r for r in human if r['game']==game and int(r['version_order'])==1]
        assert Counter(r['version'] for r in first)=={'original':3,'modified':3}
        pairs=[]
        for pid in sorted({r['participant_id'] for r in human}):
            records={r['version']:r for r in human if r['participant_id']==pid and r['game']==game}
            assert len(records)==2
            pair={'participant_id':pid,'game':game,**{m:int(records['modified'][m])-int(records['original'][m]) for m in METRICS}}
            result['human_paired_differences'].append(pair);pairs.append((pair,records))
        for metric in METRICS:
            deltas={}
            for kind in ['Human','AI']:
                groups={r['version']:r for r in result['groups'] if r['game']==game and r['evaluator']==kind}
                deltas[kind]=groups['modified'][metric+'_mean']-groups['original'][metric+'_mean']
            result['differences'].append({'game':game,'metric':metric,'human_difference':deltas['Human'],'ai_difference':deltas['AI'],
                'human_direction':sign(deltas['Human']),'ai_direction':sign(deltas['AI']),
                'same_direction_including_ties':sign(deltas['Human'])==sign(deltas['AI']),
                **({'human_paired_sample_sd':statistics.stdev(p['total_score'] for p,_ in pairs),
                    'human_pair_counts':dict(Counter(sign(p['total_score']) for p,_ in pairs))} if metric=='total_score' else {})})
        # Exploratory descriptive sensitivity: exclude entire matched pairs if
        # either observed stop was early/technical. Primary results retain all 48.
        retained=[p for p,rs in pairs if all(r['observed_stop_reason'] not in ['participant_stopped','technical_issue','interrupted'] for r in rs.values())]
        result['sensitivity'].append({'game':game,'rule':'Both versions must have a goal/out-of-moves/game-over/budget-cap observed stop; paired exclusions only.',
            'retained_participants':[p['participant_id'] for p in retained],'n_pairs':len(retained),
            'mean_total_difference':statistics.mean(p['total_score'] for p in retained) if retained else None})
    result['human_protocol']={'deviation_flags':sum(r['protocol_deviation']=='true' for r in human),
        'declared_observed_stop_mismatches':sum(r['stop_reason']!=r['observed_stop_reason'] for r in human),
        'retained_prior_attempts':sum(len(json.loads(r['prior_attempts_json'])) for r in human),
        'devices':dict(Counter(r['control_method'] for r in human))}
    (directory/'analysis_results.json').write_text(json.dumps(result,indent=2)+'\n')
    return result

def plot(result,directory):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.ticker import MultipleLocator
    matplotlib.rcParams.update({'font.family':'sans-serif','font.sans-serif':['Arial','Helvetica','DejaVu Sans'],
        'font.size':9,'axes.labelsize':9,'xtick.labelsize':9,'ytick.labelsize':9,
        'legend.fontsize':9,'pdf.fonttype':42,'svg.fonttype':'none','axes.spines.top':False,'axes.spines.right':False})
    fig,ax=plt.subplots(figsize=(6.25,2.4))
    colors={'Human':'#365D82','AI':'#B77B41'}
    for kind,offset,label in [('Human',-0.16,'Human (6 matched participants)'),('AI',0.16,'AI (5 trials per version)')]:
        values=[next(r for r in result['differences'] if r['game']==g and r['metric']=='total_score')[kind.lower()+'_difference'] for g in GAMES]
        bars=ax.bar([i+offset for i in range(4)],values,width=0.28,color=colors[kind],label=label,zorder=3)
        for bar,value in zip(bars,values):
            ax.text(bar.get_x()+bar.get_width()/2,value+(0.13 if value>=0 else -0.15),f'{value:+.2f}',
                    ha='center',va='bottom' if value>=0 else 'top',fontsize=9,color=colors[kind])
    ax.axhline(0,color='#555555',linewidth=0.9,zorder=2)
    ax.set_xticks(range(4),LABELS);ax.set_ylim(-2.5,2.5)
    ax.yaxis.set_major_locator(MultipleLocator(1))
    ax.set_ylabel('Mean total-score change\n(Modified − Original)')
    ax.grid(axis='y',color='#E4E4E4',linewidth=0.5,zorder=0)
    ax.legend(loc='upper center',bbox_to_anchor=(0.5,1.25),ncol=1,frameon=False)
    fig.subplots_adjust(left=0.14,right=0.985,bottom=0.17,top=0.77)
    fig.canvas.draw()
    stem=directory/'human_ai_difference'
    fig.savefig(directory/'human_ai_difference.pdf')
    fig.savefig(directory/'human_ai_difference.svg')
    fig.savefig(stem.with_suffix('.png'),dpi=600)
    plt.close(fig)

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--directory',type=Path,default=Path(__file__).resolve().parent)
    parser.add_argument('--no-figure',action='store_true');args=parser.parse_args()
    result=calculate(args.directory)
    if not args.no_figure:plot(result,args.directory)
    for r in result['differences']:
        if r['metric']=='total_score':print(f"{r['game']}: Human {r['human_difference']:+.6f}; AI {r['ai_difference']:+.6f}")
if __name__=='__main__':main()
