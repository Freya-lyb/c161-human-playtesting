import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('./site/',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.txt':'text/plain','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.mp3':'audio/mpeg','.xsb':'application/octet-stream'};
const server=http.createServer((req,res)=>{
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/'){res.writeHead(302,{location:'/study/'});res.end();return;}
  if(!u.pathname.startsWith('/study/')){res.writeHead(404);res.end('Not found');return;}
  let file;
  try{file=path.resolve(root,decodeURIComponent(u.pathname.slice('/study/'.length))||'.');}catch{res.writeHead(400);res.end();return;}
  if(file!==path.resolve(root)&&!file.startsWith(path.resolve(root)+path.sep)){res.writeHead(403);res.end();return;}
  try{
    if(fs.statSync(file).isDirectory())file=path.join(file,'index.html');
    if(!fs.statSync(file).isFile())throw new Error('Not a file');
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
    if(req.method==='HEAD')res.end();else fs.createReadStream(file).pipe(res);
  }catch{res.writeHead(404);res.end('Not found');}
});
server.on('error',e=>{console.error(JSON.stringify({code:e.code,port:8300,message:'Preview server could not listen. Run this command in the normal Mac Terminal; do not assume a public deployment exists.'}));process.exitCode=1;});
server.listen(8300,'127.0.0.1',()=>console.log('Human Portal preview: http://localhost:8300/study/?preview=1 (no Human records saved)'));
