import express from 'express';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { Lifecycle } from './lifecycle.js';
export function start(){
 const config=loadConfig();const lifecycle=new Lifecycle();const app=express();
 app.get('/health',(_req,res)=>res.json({ok:true,service:'NHS Engine'}));
 app.get('/ready',(_req,res)=>res.json({ok:!lifecycle.abort.signal.aborted,provider:config.provider,platformErrors:config.errors}));
 const server=app.listen(config.PORT,config.HOST);
 lifecycle.onClose(()=>new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve())));
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>void lifecycle.stop());
 return {app,server,lifecycle};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)start();
