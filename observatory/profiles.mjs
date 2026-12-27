// Local, network-disabled contract fixtures. All values are public test
// constants. Never read a parent environment or pass these to HTTP/installation.
const inert='rugsnare-offline-fixture';
const local='http://127.0.0.1:4010';
const fixtures={
  R001:{EDGAR_IDENTITY:'Offline Fixture offline@example.invalid'},
  A009:{CURRENTS_API_KEY:inert},
  A014:{SENTRY_CONFIG_DIR:'/tmp/sentry',SENTRY_CLI_NO_TELEMETRY:'1',SENTRY_AUTH_TOKEN:'sntryu_test'},
  A018:{BROWSERSTACK_USERNAME:inert,BROWSERSTACK_ACCESS_KEY:inert},
  A019:{APIFY_TOKEN:inert},
  A020:{TRANSCEND_API_KEY:inert},
  A022:{PRIVATE_APP_ACCESS_TOKEN:inert},
  A025:{SUPABASE_ACCESS_TOKEN:inert},
  A026:{TRANSCEND_API_KEY:inert},
  A027:{ITERABLE_API_KEY:inert,ITERABLE_BASE_URL:local},
  A044:{HOMEASSISTANT_URL:local,HOMEASSISTANT_TOKEN:inert},
  A066:{API_TOKEN:inert},
  A071:{MEMANTO_API_KEY:inert},
  A076:{GITLAB_PERSONAL_ACCESS_TOKEN:inert,GITLAB_DISABLE_VERSION_CHECK:"true",GITLAB_API_URL:local+'/api/v4'},
  A086:{BRAVE_API_KEY:'test-key'}
};
const setup={
  A038:{FFMPEG_SKILL_ROOTS:'/work',FFMPEG_SKILL_CACHE:'off'},
  A049:{AUTORAG_HOME:'/tmp/autorag'},
  A053:{TARGET_REPO_PATH:'/work',CGR_HOME:'/tmp/cgr',GRAPH_BACKEND:'sqlite'},
  A064:{COCOINDEX_CODE_ROOT_PATH:'/work',COCOINDEX_CODE_DIR:'/tmp/ccc',PATH:'/bundle/site/bin:/usr/local/bin:/usr/bin:/bin'}
};
export const selected=Object.keys({...fixtures,...setup}).sort();
export function recipe(m){
  if(!selected.includes(m.id))return null;
  if(!['npm','pypi'].includes(m.kind))throw Error('Local profiles only');
  return {mode:m.id==='A019'?'builtins_only':fixtures[m.id]?'offline_fixture':'local_config',revision:1,workdir:'/work',
    env:fixtures[m.id]??setup[m.id]};
}
export function localOptions(m) {
  const pro=recipe(m);
  if(!pro)return [];
  return ['--tmpfs','/work:rw,nosuid,nodev,size=128m,mode=1777','--workdir','/work',
    ...Object.entries(pro.env).flatMap(([k,v])=>['--env',k+'='+v])];
}
export function pythonCommand(m,entry) {
  if(m.id!=='A064') return ['python','-B',entry];
  return ['python','-B','-c',[
    'import pathlib, sys, runpy',
    'p=pathlib.Path("/tmp/ccc")',
    'p.mkdir()',
    'p.joinpath("global_settings.yml").write_text("embedding:\\n  provider: litellm\\n  model: ollama/nomic-embed-text\\n")',
    'sys.argv=sys.argv[1:]',
    'runpy.run_path(sys.argv[0],run_name="__main__")'
  ].join('\n'),entry];
}

export function mode(m) {
  if (m.kind==='https') return 'public_http';
  return recipe(m)?.mode??'local_default';
}


