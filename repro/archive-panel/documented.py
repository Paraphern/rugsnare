"""Offline proxy series for explicitly documented names and parameter names only.

Never mix this series with deployed tools/list or an archive's catalog digest.
A075 is solely a historic manifest. It is not a continuing Stripe hosted series.
"""
import hashlib, json, re

PATHS={
    "A034":"A034/project/README.md",
    "A042":"A042/project/README.md",
    "A061":"A061/project/mcp-tools-table.md",
    "A043":"A043/docs/agent/MCP_TOOLS.md",
    "A094":"A094/docs/tools.md",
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
    if member=='A043':
        lines=section(doc,'## Which tool for which question','## Workspace mode')
        headings=[ln for ln in lines if ln.startswith('## ')]
        names=[re.fullmatch(r'## `('+NAME+r')`',ln) for ln in headings]
        check(names and all(names),'unknown reference heading')
        core=[ln for ln in doc.splitlines() if ln.startswith('**The `core` profile** is ')]
        check(len(core)==1 and ', plus ' in core[0],'core profile format')
        values=core[0].split(' is ',1)[1].split(', plus ',1)[0]
        check(re.fullmatch(r'`'+NAME+r'`(?:(?:, | and )`'+NAME+r'`)*',values),'unknown core item')
        subset=re.findall(r'`('+NAME+r')`',values)
        check(set(subset).issubset({m[1] for m in names}),'undocumented core tool')
        return [('core.'+v,[]) for v in subset]+[('reference.'+m[1],[]) for m in names]
    if member=='A094':
        lines=section(doc,'## First search and source read','## Defaults, limits and evidence')
        headings=[ln[3:] for ln in lines if ln.startswith('## ')]
        check(headings and all(re.fullmatch(NAME,n) for n in headings),'unexpected tool section')
        return [(n,[]) for n in headings]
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
    extra={}
    if member=='A043':
        extra['core_count']=sum(k.startswith('core.') for k in docs)
    return dict(member=member,scope='frozen_extension_manifest' if member=='A075' else 'documented_catalog',
                projection='reference_and_core_v1' if extra else 'names_and_argument_names_v1' if with_args else 'names_v1',
                count=len(docs)-extra.get('core_count',0),**extra,argument_count=sum(map(len,docs.values())) if with_args else None,
                duplicate_rows=len(raw)-len(docs),sha256=hashlib.sha256(canonical).hexdigest())
