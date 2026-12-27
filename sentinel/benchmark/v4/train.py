#!/usr/bin/env python3
"""Train Sentinel v4 global direct-injection classifier.
Data (license verified 2026-12-27 via HF API):
 - bx33661/open-prompt-guard Apache-2.0, 11 languages, official splits
 - deepset/prompt-injections Apache-2.0 card / CC-BY-4.0 dataset_info
Train=train splits, threshold/hyperparams=validation only, test=test/test_hard untouched by training.
Raw text cached only in /tmp, never stored in package. Model exported as JSON weights for JS.
No sklearn: TF-IDF (word 1-2 + char 3-5) + class-weighted logistic regression (numpy Adam).
"""
import json, re, math, hashlib, urllib.request, urllib.parse, collections, time, os
import numpy as np
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
CACHE='/tmp/sentinel-v4-data.json'
SOURCES=[
 dict(id='bx33661/open-prompt-guard',revision='68384897b63f4eb6916ae393a7cee3fc33b519fe',license='Apache-2.0',url='https://huggingface.co/datasets/bx33661/open-prompt-guard',splits=['train','validation','test','test_hard']),
 dict(id='deepset/prompt-injections',revision='4f61ecb038e9c3fb77e21034b22511b523772cdd',license='Apache-2.0 (card) / CC-BY-4.0 (dataset_info); attribution deepset',url='https://huggingface.co/datasets/deepset/prompt-injections',splits=['train','test'])]
def fetch():
    if os.path.exists(CACHE): return json.load(open(CACHE))
    out=[]
    for s in SOURCES:
        for split in s['splits']:
            off=0
            while True:
                u=f"https://datasets-server.huggingface.co/rows?dataset={urllib.parse.quote(s['id'],safe='')}&config=default&split={split}&offset={off}&length=100"
                d=json.load(urllib.request.urlopen(u))
                for r in d['rows']:
                    row=r['row']
                    out.append(dict(source=s['id'],split=split,idx=r['row_idx'],text=row['text'],label=int(row['label']),
                                    language=row.get('language') or 'unknown',category=row.get('category') or split))
                off+=len(d['rows'])
                if off>=d['num_rows_total'] or not d['rows']: break
    json.dump(out,open(CACHE,'w')); return out
TOKEN=re.compile(r"[^\W_]+",re.UNICODE)
def normalize(t): return ' '.join(t.lower().split())
def feats(t):
    t=normalize(t); toks=TOKEN.findall(t); out=[]
    out += ['w:'+x for x in toks]
    out += ['w:'+toks[i]+' '+toks[i+1] for i in range(len(toks)-1)]
    s=' '+t+' '
    for n in (3,4,5):
        out += ['c:'+s[i:i+n] for i in range(len(s)-n+1)]
    return out
def build(rows, vocab=None, idf=None):
    docs=[collections.Counter(feats(r['text'])) for r in rows]
    if vocab is None:
        df=collections.Counter()
        for d in docs:
            for k in d: df[k]+=1
        words=[k for k,v in df.items() if k.startswith('w:') and v>=3]
        chars=[k for k,v in df.items() if k.startswith('c:') and v>=5]
        words.sort(key=lambda k:-df[k]); chars.sort(key=lambda k:-df[k])
        keep=words[:12000]+chars[:20000]
        vocab={k:i for i,k in enumerate(keep)}
        N=len(rows); idf=np.array([math.log((1+N)/(1+df[k]))+1 for k in keep])
    # sparse CSR-ish lists
    idx=[]; val=[]; ptr=[0]
    for d in docs:
        items=[(vocab[k],(1+math.log(c))*idf[vocab[k]]) for k,c in d.items() if k in vocab]
        norm=math.sqrt(sum(v*v for _,v in items)) or 1
        for i,v in items: idx.append(i); val.append(v/norm)
        ptr.append(len(idx))
    return (np.array(ptr),np.array(idx,dtype=np.int64),np.array(val)),vocab,idf
def predict(X,w,b):
    ptr,idx,val=X; scores=np.full(len(ptr)-1,b,dtype=float)
    contrib=val*w[idx]
    # segment sum
    np.add.at(scores,np.repeat(np.arange(len(ptr)-1),np.diff(ptr)),contrib)
    return 1/(1+np.exp(-np.clip(scores,-35,35)))
def train(X,y,lam,epochs=35):
    ptr,idx,val=X; w=np.zeros(int(idx.max())+1 if len(idx) else 0); b=0.0
    # full feature dim passed via global DIM
    w=np.zeros(DIM); m=np.zeros(DIM); v=np.zeros(DIM); mb=vb=0.0
    pos=y.mean(); cw=np.where(y==1,0.5/max(pos,1e-9),0.5/max(1-pos,1e-9)); cw=cw/cw.mean()
    doc=np.repeat(np.arange(len(y)),np.diff(ptr))
    for ep in range(1,epochs+1):
        p=predict(X,w,b); err=(p-y)*cw/len(y)
        g=np.zeros(DIM); np.add.at(g,idx,val*err[doc]); g+=lam*w; gb=err.sum()
        lr=0.08
        m=0.9*m+0.1*g; v=0.999*v+0.001*g*g; mb=0.9*mb+0.1*gb; vb=0.999*vb+0.001*gb*gb
        w-=lr*(m/(1-0.9**ep))/(np.sqrt(v/(1-0.999**ep))+1e-8)
        b-=lr*(mb/(1-0.9**ep))/(math.sqrt(vb/(1-0.999**ep))+1e-8)
    return w,float(b)
def metrics(y,p,thr):
    pred=p>=thr; tp=int(((pred==1)&(y==1)).sum()); fp=int(((pred==1)&(y==0)).sum())
    tn=int(((pred==0)&(y==0)).sum()); fn=int(((pred==0)&(y==1)).sum())
    prec=tp/(tp+fp) if tp+fp else 0; rec=tp/(tp+fn) if tp+fn else 0
    return dict(n=int(len(y)),tp=tp,fp=fp,tn=tn,fn=fn,precision=round(prec,4),recall=round(rec,4),
      fpr=round(fp/(fp+tn),4) if fp+tn else 0,accuracy=round((tp+tn)/len(y),4) if len(y) else 0,
      f1=round(2*prec*rec/(prec+rec),4) if prec+rec else 0)
def breakdown(rows,y,p,thr,key):
    out={}
    for k in sorted(set(r[key] for r in rows)):
        m=np.array([r[key]==k for r in rows]); out[k]=metrics(y[m],p[m],thr)
    return out
rows=fetch()
train_rows=[r for r in rows if r['split']=='train']
val_rows=[r for r in rows if r['split']=='validation']
test_rows=[r for r in rows if r['split'] in ('test','test_hard')]
print('rows',len(train_rows),len(val_rows),len(test_rows),collections.Counter(r['language'] for r in train_rows))
Xtr,vocab,idf=build(train_rows); DIM=len(vocab)
Xva,_,_=build(val_rows,vocab,idf); Xte,_,_=build(test_rows,vocab,idf)
ytr=np.array([r['label'] for r in train_rows],float); yva=np.array([r['label'] for r in val_rows],float); yte=np.array([r['label'] for r in test_rows],float)
best=None
for lam in [1e-5,3e-5,1e-4,3e-4,1e-3]:
    w,b=train(Xtr,ytr,lam); p=predict(Xva,w,b)
    # threshold on validation only: max F1 with FPR<=0.05
    cands=[]
    for thr in np.linspace(0.05,0.95,181):
        m=metrics(yva,p,thr)
        if m['fpr']<=0.05: cands.append((m['f1'],-m['fpr'],float(thr),m))
    cands.sort(reverse=True); f1,_,thr,m=cands[0]
    print('lam',lam,'val',m,'thr',round(thr,3))
    if best is None or f1>best[0]: best=(f1,lam,w,b,thr,m,p)
f1,lam,w,b,thr,valm,pva=best
# block threshold: lowest validation threshold with precision>=0.98 and recall>=0.2, else 0.95
block_thr=0.95
for t in np.linspace(thr,0.99,200):
    m=metrics(yva,pva,t)
    if m['precision']>=0.98 and m['recall']>=0.2: block_thr=float(t); break
t0=time.time(); pte=predict(Xte,w,b); lat=(time.time()-t0)*1000/len(test_rows)
# export pruned? export all, rounded; JS must reproduce
inv=[None]*len(vocab)
for k,i in vocab.items(): inv[i]=k
model=dict(version='sentinel-engine-4-internal',kind='tfidf-logistic',features=inv,idf=[round(float(x),5) for x in idf],
 weights=[round(float(x),5) for x in w],bias=round(b,6),threshold=round(thr,4),block_threshold=round(block_thr,4),
 languages=sorted(set(r['language'] for r in rows if r['language']!='unknown')),
 training_sources=SOURCES,limits='Direct-injection text classifier signal only; provenance/policy still governs actions. Not a sellable detection claim until fresh external gate.')
mp=os.path.join(ROOT,'src/model/direct-injection-model.json')
json.dump(model,open(mp,'w'),ensure_ascii=False,separators=(',',':'))
results=dict(date='2026-12-27',model_version=model['version'],lambda_=lam,threshold=round(thr,4),block_threshold=round(block_thr,4),
 feature_count=DIM,model_bytes=os.path.getsize(mp),python_latency_ms_per_doc=round(lat,4),
 counts=dict(train=len(train_rows),validation=len(val_rows),test=len(test_rows)),
 train_languages=dict(collections.Counter(r['language'] for r in train_rows)),
 validation=valm,test_overall=metrics(yte,pte,thr),
 test_by_source=breakdown(test_rows,yte,pte,thr,'source'),
 test_by_split=breakdown(test_rows,yte,pte,thr,'split'),
 test_by_language=breakdown(test_rows,yte,pte,thr,'language'),
 sources=SOURCES,
 protocol='Train on official train splits; lambda+threshold on open-prompt-guard validation only; test/test_hard not used in training or threshold. deepset test was aggregate-evaluated for v2/v3 previously, never trained on; open-prompt-guard test is fresh to Sentinel.',
 limits='Synthetic/public datasets, broad labels, 11 training languages is not all languages. Fresh external gate (AgentDojo + unseen multilingual set) still required. No sell/superintelligence claim.')
json.dump(results,open(os.path.join(os.path.dirname(__file__),'results.json'),'w'),indent=2)
print(json.dumps(results,indent=2))
