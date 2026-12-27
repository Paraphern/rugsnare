"""Offline proxy series for explicitly documented names and parameter names only.

Never mix this series with deployed tools/list or an archive's catalog digest.
A075 is solely a historic manifest. It is not a continuing Stripe hosted series.
"""
import hashlib, json, re

PATHS={
    "A034":"A034/project/README.md",
    "A042":"A042/project/README.md",
    "A061":"A061/project/mcp-tools-table.md",
    "A075":"A075/docs/manifest.json",
    "A090":"A090/docs/reference.mdx",
}
NAME=r'[a-zA-Z0-9_.-]+'

def check(ok,why):
    if not ok: raise ValueError(why)

def section(doc,first,last):
    lines=doc.splitlines()
    check(lines.count(first)==lines.count(last)==1,'section markers changed')
    start=lines.index(first);end=lines.index(last)
    check(start<end,'invalid ordering')
    return lines[start+1:end]

def rows(member,doc):
    if member=='A075':
        obj=json.loads(doc)
        check(obj['name']=='@stripe/mcp','wrong package')
        return [(item['name'],[]) for item in obj['tools']]
    if member in ('A061','A090'):
        if member=='A061':
            lines=section(doc,'## Review the tools table','## Dashboard tools and context window')
        else:
            lines=section(doc,'### Provider tools','## Available MCP resources')
        result=[]
        for text in lines:
            if not text.startswith('|'): continue
            cell=text.split('|')[1].strip()
            if cell=='Tool' or re.fullmatch('[-:]+',cell):continue
            check(re.fullmatch(r'`'+NAME+r'`',cell),'unknown tool-table row')
            result.append((cell[1:-1],[]))
        return result
    if member=='A034':
        lines=section(doc,'<!-- START AUTOMATED TOOLS -->','<!-- END AUTOMATED TOOLS -->')
        head='- **'; pattern=r'^- \*\*('+NAME+r')\*\* - '
        prefix='  - `'; param=r'^  - `('+NAME+r')`: '
    elif member=='A042':
        lines=section(doc,'## Available Tools','## Usage Examples')
        head='#### '; pattern=r'^#### `('+NAME+r')`$'
        prefix='- `';param=r'^- `('+NAME+r')`(?: \(optional\))?: '
    else: raise ValueError('unknown source member')
    result=[]
    for text in lines:
        if text.startswith(head):
            m=re.match(pattern,text)
            check(m,'unknown tool heading')
            result.append((m[1],[]))
        elif text.startswith(prefix):
            m=re.match(param,text)
            check(m and result,'unknown parameter')
            result[-1][1].append(m[1])
    return result

def fingerprint(member,doc):
    raw=rows(member,doc)
    check(raw,'missing documented names')
    docs={}
    for name,args in raw:
        check(isinstance(name,str) and re.fullmatch(NAME,name),'invalid name')
        check(len(set(args))==len(args),'duplicate argument name')
        names=sorted(args)
        check(name not in docs or docs[name]==names,'conflicting signatures')
        docs[name]=names
    with_args=member in ('A034','A042')
    if with_args: check(sum(map(len,docs.values()))>0,'missing expected parameters')
    values=sorted(docs.items()) if with_args else sorted(docs)
    canonical=json.dumps(values,ensure_ascii=True,separators=(',',':')).encode('ascii')
    return dict(member=member,scope='frozen_extension_manifest' if member=='A075' else 'documented_catalog',
                projection='names_and_argument_names_v1' if with_args else 'names_v1',
                count=len(docs),argument_count=sum(map(len,docs.values())) if with_args else None,
                duplicate_rows=len(raw)-len(docs),sha256=hashlib.sha256(canonical).hexdigest())
