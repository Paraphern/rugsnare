import {readFileSync} from 'node:fs'
const html=readFileSync(new URL('./setup.html',import.meta.url),'utf8')
const headers={
 'Content-Type':'text/html; charset=utf-8',
 'Referrer-Policy':'no-referrer',
 'X-Content-Type-Options':'nosniff',
 'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src https://api.github.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
}
console.log('export default {fetch(request){if(new URL(request.url).pathname!=="/")return new Response(null,{status:404});return new Response('+JSON.stringify(html)+',{headers:'+JSON.stringify(headers)+'})}}')
