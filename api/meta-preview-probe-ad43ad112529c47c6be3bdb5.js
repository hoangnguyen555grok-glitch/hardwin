'use strict';
module.exports = async function handler(req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'GET') { res.statusCode = 405; return res.end(JSON.stringify({error:'Method not allowed'})); }
  const workerUrl = String(process.env.GEED_META_PREVIEW_URL || '').trim();
  const secret = String(process.env.GEED_META_PREVIEW_SECRET || '').trim();
  if (!workerUrl || !secret) { res.statusCode=503; return res.end(JSON.stringify({ok:false,code:'ENV_MISSING'})); }
  const id = String(req.query?.id || 'hysJhzHVvl').trim();
  const allowedIds = new Set(['0Z5HimCiPR','ppnsgiT5Ue','Mku3orpZoI','hysJhzHVvl','jERIk9qytL','5va5m9LnPO']);
  if (!allowedIds.has(id)) { res.statusCode=400; return res.end(JSON.stringify({ok:false,error:'Unknown test id'})); }
  try {
    const response = await fetch(workerUrl, {
      method:'POST',
      headers:{authorization:'Bearer '+secret,'content-type':'application/json'},
      body:JSON.stringify({url:'https://www.meta.ai/share/m/'+id}),
      signal:AbortSignal.timeout(70000)
    });
    const payload = await response.json().catch(()=>({}));
    if (!response.ok || !payload.imageUrl) {
      res.statusCode=502;
      return res.end(JSON.stringify({ok:false,workerStatus:response.status,error:payload.error||'No image URL',detail:payload.detail||null,htmlLength:payload.htmlLength??null,hasImageTag:payload.hasImageTag??null,sample:payload.sample??null,imgCount:payload.imgCount??null,hasFbcdn:payload.hasFbcdn??null,fbcdnCount:payload.fbcdnCount??null,fbcdnSample:payload.fbcdnSample??null,resultType:payload.resultType??null,resultKeys:payload.resultKeys??null,resultSnippet:payload.resultSnippet??null}));
    }
    const image = new URL(payload.imageUrl);
    res.statusCode=200;
    return res.end(JSON.stringify({ok:true,workerStatus:response.status,imageHost:image.hostname,hasSignedQuery:image.search.length>0,source:payload.source,persistent:payload.persistent}));
  } catch (error) {
    res.statusCode=502;
    return res.end(JSON.stringify({ok:false,error:String(error?.message||error).slice(0,300)}));
  }
};
