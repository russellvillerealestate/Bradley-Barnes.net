import {calculators} from './finance.js';
import {mountLand} from './land.js';
import {endpoint,inbox,buildRequest,mail,post} from './intake.js';
const $=id=>document.getElementById(id);
const add=(parent,type,content,cls)=>{const e=document.createElement(type);e.textContent=content??'';if(cls)e.className=cls;parent.append(e);return e};
const groups=[
  ['Land & development',{land:'Parcel check',site:'Site work costs',flood:'Flood & elevation'}],
  ['Investing',{rental:'Rental returns',commercial:'Commercial analysis',deals:'Find an investment'}],
  ['Selling',{value:'Property value review',seller:'Closing proceeds',hold:'Sell or rent?',tax:'Property tax'}],
  ['Buying & renting',{afford:'Buying budget',listings:'Listing & price alerts',leases:'Rental openings'}]
];
const geo={
  land:['What can I build here?','Start with a street, parcel number or map pin. Check mapped conditions and see what to verify for your project.'],
  site:['What will site work cost?','Draw a route or enter a length below the map. Compare water line, driveway and other costs using your own quotes.'],
  flood:['Flood zones & elevation','Drop a pin to check a specific spot. Flood zones can change across the same parcel.']
};
const types=['House','Land','Multifamily','Commercial','Manufactured home','Other'];
const choices={
 value:['What could my property sell for?','Describe the property for a comparable sales review. Bradley will need to check recent sales and condition before giving a price opinion.',[
 ['Property address or parcel number','Street, city or parcel number'],['Property type',types],['Approximate size','Acres or square feet'],['Condition and improvements','Updates, utilities or repairs']], 'Request a value review'],
 deals:['Find an investment','Set your purchase criteria for Bradley to review. Include the return or cash flow that would make a property worth a closer look.',[
 ['Town or county','Russellville or Pope County'],['Property type',types],['Maximum price','$'],['Target return or income','Monthly cash flow or capitalization rate'],['Other requirements','Acreage, utilities or renovation plans']], 'Request a property search'],
 listings:['New listings & price drops','Describe the properties you want to hear about. Bradley will review your request before setting up any matching alerts.',[
 ['Town or county','Area of interest'],['Property type',types],['Maximum purchase price','$'],['Notify me about',['New listings and price drops','New listings','Price drops']],['Other requirements','Acreage, bedrooms or a specific street']], 'Request listing alerts'],
 leases:['Rental openings','Request email updates when a matching space opens. Availability needs confirmation. This is an inquiry, not an application.',[
 ['Town or county','Preferred area'],['Rental type',['House or apartment','Commercial space','Storage','Recreational vehicle site','Short stay']],['Maximum monthly rent','$'],['Desired start','Month or date'],['Other requirements','Size, parking or utilities']], 'Request rental updates']
};
let mode, cleanup, state={}, active, busy=false, lastKey='', lastID='', snapshot='';
const menu=$('menu'),picker=$('choose'),box=$('inputs'),dlg=$('dialog'),form=$('lead'),submit=$('submit');
for(const [title,items] of groups){
  add(menu,'h3',title);const group=add(picker,'optgroup');group.label=title;
  for(const [k,v] of Object.entries(items)){add(menu,'a',v).href='#'+k;add(group,'option',v).value=k;}
}
const svg=$('contour');
for(let i=0;i<32;i++){
  const c=document.createElementNS(svg.namespaceURI,'path');let path='';
  for(let j=0;j<=170;j++){
    const a=j*Math.PI/85,r=(11+i*5.8)*(1+Math.cos(a*3+i*.027)*.16+.045*Math.sin(a*5+.9)+.03*Math.cos(a*8));
    path+=(j?'L':'M')+(230+r*Math.cos(a)*1.4-r*.46*Math.sin(a)).toFixed(1)+' '+(79+r*.83*Math.sin(a)).toFixed(1);
  }
  c.setAttribute('d',path);c.setAttribute('stroke',i%5?'#38403e':'#907853');c.setAttribute('fill','none');c.setAttribute('stroke-width',i%5?'.85':'1.05');svg.append(c);
}
function show({address='',summary='',results=[],notes=[],error=''}){
  state={address,summary,results,notes};
  const out=$('results');out.replaceChildren();
  const [[title,amount],...rest]=results.length?results:[['Your estimate','Check entries']];
  add(out,'div',title,'eyebrow');add(out,'div',amount,'big'+(String(amount).length>15?' long':''));
  const dl=add(out,'dl');
  if(address && !choices[mode]) rest.unshift(['Location',address]);
  for(const [k,v] of rest){const r=add(dl,'div','','pair');add(r,'dt',k);add(r,'dd',v);}
  if(error)add(out,'p',error,'warn');
  notes.forEach(n=>add(out,'p',n));
  $('request').disabled=$('print').disabled=!!error;
}
function finance(tool){
  add(box,'p','Editable example amounts. Replace the figures with your own.','example');
  const grid=add(box,'div','','field-grid'),fields={};
  for(const f of tool.fields){
    const label=add(grid,'label',f.label+' ('+f.unit+')'),input=add(label,'input');
    Object.assign(input,{type:'number',inputMode:'decimal',required:true,min:f.min,max:f.max,step:f.step,value:f.value});
    fields[f.key]=input;
    if(f.hint)add(label,'span',f.hint,'hint');
  }
  function update(){
    const v=Object.fromEntries(Object.entries(fields).map(([k,i])=>[k,i.valueAsNumber]));
    try{
      const {metrics,notes}=tool.calculate(v);
      const example=tool.fields.every(f=>f.value===v[f.key]);
      const summary=[example?'Example only':'User inputs',...tool.fields.map(f=>f.label+' '+v[f.key]+' '+f.unit),...metrics.map(pair=>pair.join(' '))].join(' | ');
      show({results:metrics,summary,notes:[...(example?['Showing the example figures.']:[]),...notes]});
    }catch(e){show({error:e.message});}
  }
  add(box,'button','Reset example','reset').onclick=()=>{for(const f of tool.fields)fields[f.key].value=f.value;update()};
  grid.oninput=update;update();
}
function criteria(tool){
  const grid=add(box,'div','','field-grid');
  const entries=tool[2].map(([k,config],i)=>{
    const label=add(grid,'label',k,(!i||i===tool[2].length-1)?'wide':'');
    const list=Array.isArray(config), input=add(label,list?'select':'input');
    if(list)for(const opt of config)add(input,'option',opt);
    else if(config==='$') Object.assign(input,{type:'number',min:1,max:1e10,step:1,inputMode:'numeric',placeholder:'Amount in dollars'});
    else Object.assign(input,{maxLength:150,placeholder:config});
    input.required=i===0;
    return [k,input];
  });
  const refresh=()=>{
    const rows=entries.map(([k,i])=>[k,(i.type==='number'&&i.value?'$':'')+i.value.trim()]).filter(x=>x[1]);
    show({results:[['Your request',entries[0][1].value.trim()||'Choose a location'],...rows.filter(([k])=>k!==entries[0][0])],summary:rows.map(row=>row.join(' — ')).join(' | '),address:entries[0][1].value.trim(),notes:[mode==='value'?'A local review is required. This is not an appraisal.':'Review your criteria and add your contact details when ready.']});
  };
  grid.oninput=refresh;refresh();
  if(mode==='leases'){
    let a=add(box,'a','Browse Russellville.Rent','external');a.href='https://russellville.rent/';
  }
  return ()=>{
    const first=entries[0][1];first.setCustomValidity(first.value.trim()?'':'Please enter the property or area.');
    first.oninput=()=>first.setCustomValidity('');
    return entries.every(([,i])=>i.reportValidity());
  };
}
function render(){
  if(dlg.open)dlg.close();
  cleanup?.();cleanup=null;active=null;box.replaceChildren();
  const id=location.hash.slice(1);mode=[...picker.options].some(o=>o.value===id)?id:'land';picker.value=mode;
  for(const a of menu.querySelectorAll('a'))if(a.hash==='#'+mode)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  const tool=calculators[mode]||geo[mode]||choices[mode];
  $('heading').textContent=tool.title||tool[0];$('desc').textContent=tool.intro||tool[1];
  document.title=$('heading').textContent+' | Bradley Barnes · Live.Love.Arkansas';
  $('request').textContent=choices[mode]?.[3]||(geo[mode]?'Ask Bradley about this land':'Ask Bradley to review');
  if(geo[mode])cleanup=mountLand(box,mode,show);
  else if(choices[mode])active=criteria(tool);else finance(tool);
}
picker.onchange=()=>{location.hash=picker.value};
window.onhashchange=()=>{render();$('heading').focus({preventScroll:true});document.querySelector('.workspace').scrollIntoView({block:'start'})};
$('print').onclick=()=>window.print();
$('request').onclick=()=>{
  if(active&&!active())return;
  form.reset();form.hidden=false;submit.disabled=false;$('notice').replaceChildren();
  $('contactTitle').textContent=$('request').textContent;
  $('context').textContent=$('heading').textContent;
  form.elements.property.value=state.address.slice(0,180);
  form.elements.property.readOnly=!!choices[mode];
  $('propertyLabel').querySelector('span').textContent=mode==='value'?'Property':'Property or area';
  snapshot=state.summary.replaceAll('Checking…','Pending verification');
  $('sharePanel').hidden=!snapshot;
  form.elements.share.checked=!!choices[mode]||!!geo[mode];form.elements.share.disabled=!!choices[mode];
  $('shared').textContent=snapshot;$('shared').hidden=!form.elements.share.checked;
  $('agree').textContent=(mode==='leases'||mode==='listings')?'I want Bradley to email me about this search, including ongoing matching alerts. I can ask to stop at any time.':'Bradley may use my information to research this request and reply by email.';
  $('sendHelp').textContent=endpoint?'Bradley uses automated tools to help review requests.':'Your email app will open with a draft. Send it there to complete your request. Bradley uses automated tools to assist with review.';
  submit.textContent=endpoint?'Send request':'Continue to email';
  dlg.showModal();dlg.scrollTop=0;
};
form.elements.share.onchange=()=>{$('shared').hidden=!form.elements.share.checked};
dlg.querySelector('.close').onclick=()=>{if(!busy)dlg.close()};
dlg.oncancel=e=>{if(busy)e.preventDefault()};
form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const notice=$('notice');notice.replaceChildren();
  const data=Object.fromEntries(new FormData(form));
  const summary=form.elements.share.checked?snapshot:'';
  const key=JSON.stringify([mode,data,summary]);
  if(lastKey!==key){lastID=crypto.randomUUID();lastKey=key}
  let req;
  try{req=buildRequest(lastID,mode,data,summary)}
  catch(err){notice.textContent=err.message;return;}
  busy=true;submit.disabled=true;
  try{
    if(endpoint){
      notice.textContent='Sending request…';
      await post(req);
      form.hidden=true;notice.textContent='Request received. Reference '+req.id+'. Keep this number for your records.';lastKey='';return;
    }
    location.href=mail(req).url;
  }catch{notice.textContent='Delivery could not be confirmed. Retrying uses the same reference. ';}
  finally{busy=false;submit.disabled=false}
  const msg=mail(req);
  notice.append('If your email app did not open, copy your request and email it to '+inbox+'.');
  const copy=add(notice,'button','Copy request');copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(msg.text);copy.textContent='Copied';}catch{add(notice,'pre',msg.text);copy.remove()}
  };
  add(notice,'a','Call Bradley instead').href='tel:+14799707301';
  notice.scrollIntoView({block:'nearest'});
};
render();
