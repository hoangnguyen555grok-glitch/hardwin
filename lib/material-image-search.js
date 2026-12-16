(() => {
"use strict";
const input=document.getElementById("librarySearch"), toolbar=input?.closest(".toolbar");
const assetGrid=document.getElementById("assetGrid");
if(!input||!toolbar||!assetGrid||document.getElementById("geedImageSearch"))return;
const topics=[
["Cổ đại","ancient civilization ruins ancient architecture historical city"],
["Hiện đại","modern city architecture urban street modern buildings"],
["Nhân vật","character illustration portrait costume character concept art"],
["Vũ khí","historical sword shield spear armor fantasy weapon prop"],
["Thiên nhiên","nature forest mountains landscape wildlife"],
["Bãi biển","tropical beach coastline ocean seascape"],
["Đạo cụ","cinematic props objects vintage tools"],
["Hiệu ứng","visual effects smoke fire light particle effect"],
["Hoạt hình","cartoon animation character illustration"]
];
const synonyms=[
[/cổ đại|cổ xưa|trung cổ/iu,"ancient civilization ruins historical architecture medieval"],
[/hiện đại|thành phố|đô thị/iu,"modern city urban architecture skyscraper"],
[/nhân vật|con người|chân dung/iu,"character portrait person costume illustration"],
[/vũ khí|kiếm|khiên|giáo/iu,"sword shield spear armor historical weapon prop"],
[/thiên nhiên|rừng|núi|động vật/iu,"nature forest mountain wildlife landscape"],
[/bãi biển|biển|đại dương/iu,"beach ocean coast tropical seascape"],
[/đạo cụ|đồ vật|vật dụng/iu,"cinematic props objects vintage tools"],
[/hoạt hình|phim hoạt hình/iu,"cartoon animation character illustration"],
[/hiệu ứng|khói|lửa|ánh sáng/iu,"visual effect smoke fire light particle"]
];
const style=document.createElement("style");
style.textContent="#geedImageSearch{margin:18px 0 24px;padding:16px;border:1px solid #34445a;border-radius:14px;background:linear-gradient(145deg,#182536,#141b27)}#geedImageSearch .gis-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}#geedImageSearch h3{margin:0;font-size:14px}#geedImageSearch .gis-note{color:#8fa2ba;font-size:10px}#geedImageSearch .gis-topics{display:flex;gap:7px;flex-wrap:wrap;margin:12px 0}#geedImageSearch button{border:1px solid #3a4d66;border-radius:999px;background:#202f43;color:#dceaff;padding:7px 10px;font:inherit;font-size:11px;cursor:pointer}#geedImageSearch button:hover{border-color:#83aee8}#geedImageSearch .gis-status{min-height:20px;color:#9aabc0;font-size:11px;margin:5px 0 10px}#geedImageSearch .gis-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:11px}#geedImageSearch .gis-card{overflow:hidden;border:1px solid #334258;border-radius:11px;background:#101824;min-width:0}#geedImageSearch .gis-card img{display:block;width:100%;height:145px;object-fit:contain;background:#0b111a}#geedImageSearch .gis-body{padding:10px;display:grid;gap:6px}#geedImageSearch .gis-title{font-size:11px;font-weight:700;line-height:1.4;overflow-wrap:anywhere}#geedImageSearch .gis-meta{font-size:9px;color:#93a4b9;line-height:1.5}#geedImageSearch .gis-actions{display:flex;gap:6px;flex-wrap:wrap}#geedImageSearch .gis-actions a,#geedImageSearch .gis-actions button{font-size:10px;text-decoration:none;padding:6px 8px}#geedImageSearch .gis-more{display:block;margin:14px auto 0}@media(max-width:560px){#geedImageSearch{padding:12px}#geedImageSearch .gis-grid{grid-template-columns:repeat(2,minmax(0,1fr))}#geedImageSearch .gis-card img{height:125px}}";
document.head.appendChild(style);
const panel=document.createElement("section");panel.id="geedImageSearch";panel.setAttribute("aria-label","Tìm hình ảnh bên ngoài");
panel.innerHTML='<div class="gis-head"><h3>🔎 Tìm hình ảnh mở rộng</h3><span class="gis-note">Wikimedia Commons · Không lọc theo ngày · Kiểm tra giấy phép trước khi dùng</span></div><div class="gis-topics" aria-label="Chủ đề tìm nhanh"></div><div class="gis-status" role="status" aria-live="polite">Nhập từ khóa hoặc chọn chủ đề để tìm thêm hình ảnh bên ngoài thư viện.</div><div class="gis-grid"></div><button class="gis-more" type="button" hidden>Tải thêm kết quả</button>';
toolbar.insertAdjacentElement("afterend",panel);
const topicWrap=panel.querySelector(".gis-topics"),status=panel.querySelector(".gis-status"),resultGrid=panel.querySelector(".gis-grid"),moreButton=panel.querySelector(".gis-more");
let timer=0,controller=null,activeQuery="",offset=0,busy=false,skipNextInputSearch=false;
function textFromHtml(value){const doc=new DOMParser().parseFromString(String(value||""),"text/html");return(doc.body.textContent||"").replace(/\s+/g," ").trim().slice(0,180)}
function safeHttps(value){try{const u=new URL(value);return u.protocol==="https:"?u.href:""}catch{return""}}
function buildQuery(value){const raw=String(value||"").trim(),extra=synonyms.filter(([p])=>p.test(raw)).map(([,w])=>w);return[raw,...extra].filter(Boolean).join(" ")}
function makeTopicButton(label,query){const b=document.createElement("button");b.type="button";b.textContent=label;b.addEventListener("click",()=>{input.value=label;skipNextInputSearch=true;input.dispatchEvent(new Event("input",{bubbles:true}));runSearch(query,true)});topicWrap.appendChild(b)}
topics.forEach(([label,query])=>makeTopicButton(label,query));
function renderCard(page){
const info=page?.imageinfo?.[0],thumb=safeHttps(info?.thumburl||info?.url),original=safeHttps(info?.url),source=safeHttps(info?.descriptionurl);
if(!thumb||!original||!source)return null;
const meta=info.extmetadata||{},title=String(page.title||"").replace(/^File:/,""),author=textFromHtml(meta.Artist?.value||meta.Credit?.value||"Chưa ghi tác giả"),license=textFromHtml(meta.LicenseShortName?.value||meta.UsageTerms?.value||"Cần kiểm tra giấy phép");
const card=document.createElement("article");card.className="gis-card";
const img=document.createElement("img");img.src=thumb;img.alt=title;img.loading="lazy";img.decoding="async";img.referrerPolicy="no-referrer";img.addEventListener("error",()=>card.remove(),{once:true});card.appendChild(img);
const body=document.createElement("div");body.className="gis-body";
const name=document.createElement("div");name.className="gis-title";name.textContent=title;body.appendChild(name);
const detail=document.createElement("div");detail.className="gis-meta";detail.textContent="Tác giả: "+author+" · Giấy phép: "+license;body.appendChild(detail);
const actions=document.createElement("div");actions.className="gis-actions";
const open=document.createElement("a");open.href=source;open.target="_blank";open.rel="noopener noreferrer";open.textContent="Xem nguồn";actions.appendChild(open);
const copy=document.createElement("button");copy.type="button";copy.textContent="Sao chép URL ảnh";
copy.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(original);copy.textContent="Đã sao chép"}catch{const f=document.createElement("textarea");f.value=original;f.style.position="fixed";f.style.opacity="0";document.body.appendChild(f);f.select();const ok=document.execCommand("copy");f.remove();copy.textContent=ok?"Đã sao chép":"Không sao chép được"}});
actions.appendChild(copy);body.appendChild(actions);card.appendChild(body);return card;
}
async function runSearch(query,reset=false){
const q=String(query||"").trim();if(!q){controller?.abort();activeQuery="";resultGrid.replaceChildren();status.textContent="Nhập từ khóa hoặc chọn chủ đề để tìm thêm hình ảnh bên ngoài thư viện.";moreButton.hidden=true;return}
if(reset||q!==activeQuery){controller?.abort();activeQuery=q;offset=0;resultGrid.replaceChildren();moreButton.hidden=true}
if(busy&&!reset)return;busy=true;controller=new AbortController();status.textContent="Đang tìm hình ảnh phù hợp…";moreButton.disabled=true;
try{
const params=new URLSearchParams({action:"query",generator:"search",gsrsearch:"filetype:bitmap "+buildQuery(q),gsrnamespace:"6",gsrlimit:"20",gsroffset:String(offset),prop:"imageinfo",iiprop:"url|extmetadata",iiurlwidth:"480",format:"json",origin:"*"});
const response=await fetch("https://commons.wikimedia.org/w/api.php?"+params,{signal:controller.signal,mode:"cors",credentials:"omit"});
if(!response.ok)throw new Error("Nguồn ảnh tạm thời không phản hồi.");
const data=await response.json(),pages=Object.values(data.query?.pages||{}).sort((a,b)=>a.index-b.index);
for(const page of pages){const card=renderCard(page);if(card)resultGrid.appendChild(card)}
offset+=pages.length;status.textContent=resultGrid.children.length?"Đã tìm thấy "+resultGrid.children.length.toLocaleString("vi-VN")+" hình ảnh · Không giới hạn theo ngày · Wikimedia Commons.":"Chưa tìm thấy ảnh phù hợp. Thử từ khóa tiếng Anh hoặc chọn chủ đề khác.";
moreButton.hidden=pages.length<20;
}catch(error){if(error.name!=="AbortError")status.textContent=error.message||"Không thể tìm ảnh lúc này."}
finally{busy=false;moreButton.disabled=false}
}
input.addEventListener("input",()=>{if(skipNextInputSearch){skipNextInputSearch=false;return}window.clearTimeout(timer);const q=input.value.trim();if(q.length<2){runSearch("");return}timer=window.setTimeout(()=>runSearch(q,true),400)});
moreButton.addEventListener("click",()=>runSearch(activeQuery,false));
const empty=document.getElementById("emptyState");input.addEventListener("input",()=>{if(empty&&input.value.trim().length>=2)empty.hidden=true});
})();