// Public configuration. No credentials or contact submissions are stored in this project.
export const endpoint = '';
export const inbox = 'brad970@live.com';
export const kinds = ['land','site','flood','rental','commercial','hold','seller','tax','afford','value','deals','listings','leases'];
export function buildRequest(id,tool,data,summary='') {
  const clean = (s,n)=>String(s??'').replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,n);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)||!kinds.includes(tool)||!data.consent||data.website) throw Error('Please check the form and try again.');
  const req = {version:1,id,tool,name:clean(data.name,70),email:clean(data.email,150),property:clean(data.property,180),
    when:clean(data.when,35),message:clean(data.message,540),summary:clean(summary,1500),consent:true};
  if(!req.name||!req.property||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.email))throw Error('Enter a name, email and property or area.');
  return req;
}
export function mail(req) {
  const subject='BB Property • '+req.tool+' • '+req.id;
  const body=['BradleyBarnes.net property request v1','Request '+req.id,'Tool '+req.tool,'Name '+req.name,'Reply email '+req.email,'Property or area '+req.property,'Timeline '+req.when,req.message&&'Question '+req.message,req.summary&&'Selected details '+req.summary,'Email follow-up requested.'].filter(Boolean).join('\r\n');
  return {url:'mailto:'+inbox+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body),text:subject+'\n'+body};
}
export async function post(req,url=endpoint){
  const parsed=new URL(url);
  if (parsed.protocol!=='https:') throw Error('Secure submission is unavailable.');
  const result=await fetch(parsed,{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify(req),headers:{'Content-Type':'text/plain;charset=UTF-8'},signal:AbortSignal.timeout(20000)});
  if(!result.ok)throw Error('No receipt');
  const receipt=await result.json();
  if(!receipt.ok||receipt.id!==req.id)throw Error('No receipt');
  return req.id;
}
