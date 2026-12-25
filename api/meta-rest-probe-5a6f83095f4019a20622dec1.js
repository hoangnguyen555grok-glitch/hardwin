'use strict';
const { extractRenderedMetaImage } = require('./materials/meta-preview')._test;
module.exports = async function handler(req, res) {
  res.setHeader('content-type','application/json; charset=utf-8');
  res.setHeader('cache-control','no-store');
  const token=String(process.env.GEED_AI_CLOUDFLARE_API_KEY||'').trim();
  if(!token){res.statusCode=503;return res.end(JSON.stringify({ok:false,code:'NO_EXISTING_CF_KEY'}));}
  try {
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/f4df9240194ca588762b344f6a7905c1/browser-rendering/content',{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({url:'https://www.meta.ai/share/m/5va5m9LnPO',gotoOptions:{waitUntil:'domcontentloaded',timeout:60000},waitForSelector:{selector:'img[src*="fbcdn.net"]',timeout:30000},bestAttempt:true,actionTimeout:45000,viewport:{width:1440,height:1000}}),
      signal:AbortSignal.timeout(70000)
    });
    const payload=await response.json().catch(()=>({}));
    const html=typeof payload.result==='string'?payload.result:'';
    const imageUrl=extractRenderedMetaImage(html);
    let imageHost=null;try{imageHost=imageUrl?new URL(imageUrl).hostname:null;}catch{}
    res.statusCode=200;
    return res.end(JSON.stringify({ok:response.ok&&!!imageUrl,httpStatus:response.status,apiSuccess:payload.success,errors:(payload.errors||[]).map(e=>({code:e.code,message:e.message})),htmlLength:html.length,imageHost,hasImage:!!imageUrl}));
  }catch(error){res.statusCode=502;return res.end(JSON.stringify({ok:false,error:String(error?.message||error).slice(0,300)}));}
};
