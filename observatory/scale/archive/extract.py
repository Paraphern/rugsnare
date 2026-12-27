"""Verify published gzip bytes. Parse only inert metadata linked to the frozen panel."""
import csv, gzip, hashlib, json, os, re, subprocess, sys
from pathlib import Path
from contextlib import contextmanager
BASE=Path(__file__).resolve().parent
SOURCES=json.loads((BASE/'sources.json').read_bytes())
def check(ok):
    if not ok: raise ValueError('Integrity check failed')
def links():
    with (BASE/'links.csv').open() as f:
        ids={r['serverId']:r['id'] for r in csv.DictReader(f)}
    check(len(ids)==900 and sorted(ids.values())==['B%03d'%i for i in range(1,901)])
    return ids

@contextmanager
def publish(day,file,local):
    pin=SOURCES[day][file]
    if local:
        source=Path(local)/('2026-12-'+day)/(file+'.jsonl.gz')
        check(source.stat().st_size==pin['bytes'])
        with source.open('rb') as f:check(hashlib.file_digest(f,'sha256').hexdigest()==pin['sha256'])
        with gzip.open(source) as f:yield f
        return
    base='https://huggingface.co/datasets/alexar76/histor-mcp-tool-definitions/resolve/'
    urls=[base+SOURCES[day]['commit']+'/'+file+'.jsonl.gz',
          'https://histor.modelmarket.dev/datasets/2026-12-'+day+'/'+file+'.jsonl.gz']
    for i,url in enumerate(urls):
        print('Reading',day,file,i,flush=True)
        args=['curl','--proto','=https','--proto-redir','=https','--connect-timeout','20',
              '--max-time','2600','--max-filesize',str(pin['bytes']),'-fsSL',url]
        p=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,bufsize=2**20)
        start=p.stdout.peek(2)
        if start.startswith(b'\x1f\x8b'): break
        p.kill()
        p.wait()
    else: raise ValueError('No published file available')
    sha=hashlib.sha256()
    class Reader:
        size=0
        def read(self,n):
            buf=p.stdout.read(n)
            self.size+=len(buf)
            check(self.size<=pin['bytes'])
            sha.update(buf)
            return buf
    try:
        stream=Reader()
        with gzip.GzipFile(fileobj=stream) as f: yield f
        check(p.wait(timeout=20)==0 and stream.size==pin['bytes'] and sha.hexdigest()==pin['sha256'])
    finally:
        if p.poll() is None:p.kill();p.wait()

def main(day,local):
    keys=links()
    targets=set()
    with publish(day,'package_observations',local) as f:
        for i,line in enumerate(f,1):
            if line.split(b'"serverId":"',1)[-1][:16].decode('ascii') not in keys:continue
            r=json.loads(line)
            if r['serverId'] in keys and r['status']=='ok' and r['toolSetDigest'] and r['toolCount']:
                targets.add(r['toolSetDigest'].encode('ascii'))
        check(i==SOURCES[day]['package_observations']['rows'])
    print('Requested catalogs',len(targets),flush=True)
    found=set()
    with publish(day,'toolsets',local) as src, open('selected-'+day+'.jsonl','wb') as out:
        for i,line in enumerate(src,1):
            if i%25000==0:print('Rows',i,'selected',len(found),flush=True)
            head=line[:192]
            pos=head.find(b'"sha256-')
            check(pos>=0 and head[pos+52:pos+53]==b'"')
            key=head[pos+1:pos+52]
            if key not in targets:continue
            row=json.loads(line)
            check(row['digest'].encode()==key and key not in found)
            found.add(key)
            out.write(line)
        check(i==SOURCES[day]['toolsets']['rows'])
    print('Verified rows',i,'available',len(found),'missing',len(targets-found))
    check(len(found)>0)

if __name__=='__main__':main(sys.argv[1],sys.argv[2] if len(sys.argv)>2 else None)
