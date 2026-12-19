from pathlib import Path
import sys
a=Path('original/tools.ts').read_text()
case=sys.argv[1]
variants={
'clean':[],
'tighten':[('.max(100)','.max(99)')],
'required':[(".string()\n          .optional()\n          .describe('Substring match on monster name and type.')", ".string()\n          .describe('Substring match on monster name and type.')")],
'optional':[('        crMin: z','        terrain: z.string().optional(),\n        crMin: z')],
'copy':[("title: 'Get a monster'","title: 'Get an SRD monster'"),('Fetch a single SRD monster by its slug','Retrieve an SRD monster by its slug')],
'rename':[("    'get_monster',\n    {", "    'get_monster_v2',\n    {")],
}
for old,new in variants[case]:
 assert a.count(old)==1,(case,old,a.count(old))
 a=a.replace(old,new,1)
Path('src/tools.ts').write_text(a)
