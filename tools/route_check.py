import json,heapq,math,sys
N=json.load(open('data/ski-net.json'))
nodes,E,names,types=N['nodes'],N['edges'],N['names'],N['types']
DC=['green','blue','red','black','black (expert)','off-piste','link']
out={}
for i,e in enumerate(E):out.setdefault(e[0],[]).append(i)
def route(a,b,avoid=False):
    D={a:0};P={};h=[(0,a)]
    while h:
        d,n=heapq.heappop(h)
        if n==b:break
        if d>D.get(n,1e18):continue
        for i in out.get(n,[]):
            e=E[i]
            if avoid and e[2]==0 and e[4] in (3,4,5):continue
            if e[2]==0 and e[4]==5:continue
            nd=d+e[6]
            if nd<D.get(e[1],1e18):D[e[1]]=nd;P[e[1]]=i;heapq.heappush(h,(nd,e[1]))
    if b not in D:return None
    seq=[];n=b
    while n!=a:i=P[n];seq.append(i);n=E[i][0]
    return D[b],seq[::-1]
def steps(seq):
    out=[]
    for i in seq:
        e=E[i];k=e[2];nm=names[e[3]]
        if k==1:out.append(f"LIFT {nm} ({types[e[4]]})")
        elif k==3:out.append(f"RIDE DOWN {nm}")
        elif k==0:
            s=f"ski {nm or '(unnamed)'} [{DC[e[4]]}]"
            if out and out[-1].startswith('ski') and out[-1].split(' [')[0]==s.split(' [')[0]:continue
            out.append(s)
    return out
dest={k:n for k,_,n in N['dest']}
def liftend(name,end):
    for e in E:
        if e[2]==1 and names[e[3]]==name:return e[0] if end=='b' else e[1]
tests=[('Roches Noires bottom',dest['rochesnoires'],'italy'),('La Thuile village',dest['italy'],'rochesnoires'),('Roches Noires bottom',dest['rochesnoires'],'eucherts'),('Les Eucherts',dest['eucherts'],'park'),('Top of Fort',liftend('Fort','t'),'rochesnoires'),('Top of Mont Valaisan',liftend('Mont Valaisan Express','t'),'italy'),('La Thuile village',dest['italy'],'park')]
for lab,a,dk in tests:
    for avoid in (False,True):
        r=route(a,dest[dk],avoid)
        print(f"\n== {lab} -> {dk}{' (no blacks)' if avoid else ''}: ",end='')
        if not r:print('NO ROUTE');continue
        print(f"{r[0]/60:.0f} min");print('   '+'\n   '.join(steps(r[1])))
# reachability from every lift top to every destination
bad=[]
for e in E:
    if e[2]==1:
        for k,_,n in N['dest']:
            if not route(e[1],n):bad.append((names[e[3]],k))
print('\nunreachable (lift top -> dest):',len(bad),bad[:20])
