'use strict';
// The list already fixes both A/B order and trial order. Never reshuffle in the browser.
(() => {
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const app = $('app');
const path = location.pathname.replace(/index\.html$/, '');
const pidValid = s => /^P(0[1-9]|10)$/.test(s);
const gap = .5, iti = 500;
let pid, plan, ctx, session, storageKey, audio = new Map(), experiment;
const header = (tag,title) => '<div class="eyebrow">'+tag+'</div><h1>'+title+'</h1>';
const btn = (label,id='go',disabled=false) => '<button type="button" class="primary" id="'+id+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
const errorBox = '<div role="alert" id="error"></div>';
function screen(el,html){
  el.innerHTML='<article>'+html+'</article>';
  window.scrollTo(0,0);
}
const bands = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 14v4m6-10v16m7-21v26m7-20v14m6-11v8" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.8"/></svg>';
function wave(){
  let lines='';
  for(let k=0;k<119;k++){
    const h=1.5+(Math.exp(-(((k-37)/11)**2))*27+Math.exp(-(((k-72)/18)**2))*30+5)*(.47+.53*Math.cos(k*1.65)**2);
    lines+='<path d="M'+(24+4*k)+' '+(44-h)+'v'+2*h+'" stroke="'+(k<59?'#177568':'#49988a')+'"/>';
  }
  return '<svg class="wave" viewBox="0 0 520 88" preserveAspectRatio="none" stroke-width="2.3" stroke-linecap="round" aria-hidden="true">'+lines+'</svg>';
}
function intro(){
  const codes=new URLSearchParams(location.search).getAll('pid');
  pid=(codes[0]||'').trim().toUpperCase();
  if(codes.length!==1||!pidValid(pid)){
    screen(app,header('普通话语音感知实验','请使用专属邀请链接')+
      '<p>当前链接缺少有效的参与编号。请重新打开完整的邀请链接，或联系邀请你参加实验的研究者。</p>');
    return;
  }
  $('badge').textContent='参与编号　'+pid;
  screen(app,`
    <div class="hero"><h1>普通话语音感知实验</h1>${wave()}</div>
    <p><strong>欢迎参加本次语音感知实验！</strong></p>
    <p>本实验旨在研究人们辨别真实人声与人工智能生成语音的能力。实验过程中，你将听到若干组普通话语音，并根据自己的听觉感受作出判断。</p>
    <div class="facts"><div><small>预计用时</small><b>15–20 分钟</b></div><div><small>实验题数</small><b>60 题</b></div><div><small>休息次数</small><b>2 次</b></div></div>
    <h2>实验开始前，请确保</h2>
    <ul class="steps">
      <li>你是普通话母语者。</li><li>你使用电脑完成实验，并全程佩戴耳机。</li>
      <li>你处于安静、不受干扰的环境中。</li><li>你有充足的时间独立完成本次实验。</li>
    </ul>
    <div class="notice">请勿使用手机、平板电脑或外放扬声器完成实验。</div>
    <h2>参与说明</h2>
    <p>本实验的参与完全自愿，你可以随时退出。所收集的数据仅用于学术研究。</p>
    <p>实验结束后，请按照页面提示下载实验结果文件，并将其发送给研究者。</p>
    <label class="pick consent"><input id="consent" type="checkbox">我已阅读并理解以上信息，确认符合实验参与条件，并自愿参加本次实验。</label>
    ${errorBox}${btn('同意并继续','go',true)}`);
  $('consent').onchange=()=>{$('go').disabled=!$('consent').checked};
  $('go').onclick=async()=>{
    if(!$('consent').checked)return;
    $('go').disabled=true;$('consent').disabled=true;$('go').textContent='正在加载…';
    try {
      plan=await loadPlan(pid);
      storageKey='perception-v4:'+path+pid;
      const stored=sessionStorage.getItem(storageKey);
      session=stored?JSON.parse(stored):{id:cryptoId(),consent_utc:new Date().toISOString(),rows:[],pending:null,questionnaire:null};
      if(!Array.isArray(session.rows)||session.rows.length>60||session.rows.some((r,i)=>r.trial_index!==i+1||r.audio_A!==plan[i].audio_A||r.audio_B!==plan[i].audio_B))throw Error('版本冲突');
      if(session.pending){
        const t=plan[session.rows.length];
        if(!t||t.trial_index!==session.pending.trial_index||t.audio_A!==session.pending.audio_A||t.audio_B!==session.pending.audio_B)throw Error('版本冲突');
        session.rows.push({...t,response:'',rt_ms:'',playback_error:'reload_interrupted',tab_switch:1});
        session.pending=null;
      }
      save();
      if(session.questionnaire)return finish();
      if(session.rows.length===60)return survey();
      testSound();
    } catch(e){
      $('error').textContent=e.message==='版本冲突'?'已有进度与当前列表不一致，请联系研究者。':'无法读取列表或暂存进度。请检查网络和浏览器存储设置后重试。';
      $('go').disabled=false;$('consent').disabled=false;$('go').textContent='同意并继续';
    }
  };
}
function cryptoId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>v.toString(16).padStart(2,'0')).join('');
}
function save(){sessionStorage.setItem(storageKey,JSON.stringify(session))}
async function request(url){
  const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),35000);
  try{
    const r=await fetch(url,{signal:ctl.signal});
    if(!r.ok)throw Error('load');
    return await r.arrayBuffer();
  }finally{clearTimeout(timer)}
}
async function loadPlan(code){
  const data=JSON.parse(new TextDecoder().decode(await request('lists/'+code+'.json')));
  const paths=new Set();
  if(!Array.isArray(data)||data.length!==60)throw Error('list');
  data.forEach((t,j)=>{
    if(t.trial_index!==j+1||t.block!==1+Math.floor(j/20)||t.trial_in_block!==1+j%20)throw Error('order');
    for(const p of [t.audio_A,t.audio_B]){
      if(!/^stimuli\/[a-f0-9]{24}\.wav$/.test(p)||paths.has(p))throw Error('audio');
      paths.add(p);
    }
  });
  return data;
}
async function unlock(){
  if(!ctx||ctx.state==='closed')ctx=new (window.AudioContext||window.webkitAudioContext)();
  if(ctx.state!=='running')await ctx.resume();
  if(ctx.state!=='running')throw Error('suspended');
}
function testSound(){
  screen(app,header('设备准备','耳机及音量测试')+
    (session.rows.length?'<div class="notice">已记录 '+session.rows.length+' 题。若上次在播放或作答中刷新，那一题会记为中断，不会重复播放。</div>':'')+`
    <p>请佩戴好耳机，点击下方按钮播放测试音频，并将音量调整至清晰、舒适的水平。</p>
    <div class="testbox"><button id="test">▶　播放测试音频</button><p class="small" id="soundHint" role="status">测试音频可以重复播放。</p></div>
    <h2>请确保</h2>
    <ul class="steps"><li>你能够通过耳机清晰地听到测试音频。</li><li>当前音量舒适，声音不会过大或过小。</li><li>在接下来的实验过程中，请尽量保持音量不变。</li></ul>
    ${errorBox}${btn('我已准备好，继续','go',true)}`);
  $('test').onclick=async()=>{
    $('go').disabled=true;$('test').disabled=true;$('error').textContent='';
    try{
      await unlock();
      $('soundHint').textContent='正在播放两声提示音…';
      const osc=ctx.createOscillator(),gain=ctx.createGain(),start=ctx.currentTime+.05;
      osc.frequency.value=460;osc.connect(gain);gain.connect(ctx.destination);
      gain.gain.value=0;
      for(const t of [start,start+.64]){
        gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(.065,t+.035);
        gain.gain.setValueAtTime(.065,t+.34);gain.gain.linearRampToValueAtTime(0,t+.4);
      }
      osc.onended=()=>{$('soundHint').textContent='播放完毕。测试音频可以重复播放。';$('test').disabled=false;$('go').disabled=false};
      osc.start(start);osc.stop(start+1.07);
    }catch{$('error').textContent='无法启动音频，请检查声音设置或更换浏览器。';$('test').disabled=false}
  };
  $('go').onclick=()=>{$('go').disabled=true;run().catch(fatal)};
}
function instructions(){
  return `<h1>实验任务说明</h1>
    <p>在接下来的实验中，你将听到 <strong>60 组普通话语音</strong>。</p>
    <p>每组包含两段内容相同的语音，依次播放语音 A 和语音 B。其中一段是真实人声，另一段是由人工智能（AI）生成的语音。</p>
    <div class="task"><p>你的任务是判断</p><h2>哪一段语音是由 AI 生成的？</h2>
    <p>每组语音播放完毕后，请用鼠标点击 A 或 B 作答。</p></div>
    <h2>请注意</h2><ul class="steps">
    <li>每段语音仅播放一次，无法重复播放。</li>
    <li>两段语音全部播放完毕后，方可作答。</li>
    <li>如果无法确定，请根据你的直觉作出选择。</li>
    <li>提交答案后将自动进入下一题，无法返回修改。</li>
    <li>实验过程中不会提供正确答案或反馈。</li>
    <li>请勿刷新页面、切换浏览器标签页或中途关闭实验窗口。</li></ul>
    <p>实验共分为三个部分，每部分包含 20 道题，期间设有两次短暂休息。</p>`;
}
function fatal(){
  screen(app,header('运行中断','实验暂时无法继续')+'<p>请保留当前标签页，联系研究者。刷新后请使用原编号恢复已保存的进度。</p>');
}
async function prepare(el,b,rest){
  audio.clear();
  const todo=plan.slice((b-1)*20,b*20).flatMap(t=>[t.audio_A,t.audio_B]);
  const first=session.rows.length+1;
  const lead=rest
    ? `<h1>休息一下</h1><div class="restCount">已完成 <b>${session.rows.length}</b> / 60 题</div>
       <p>现在可以稍作休息，准备好后请继续实验。</p><p>请保持当前页面开启。</p>`
    : first===1?instructions():`<h1>继续实验</h1><p>接下来从第 ${first} 题开始。</p>`;
  screen(el,lead+`
    <div class="loadrow"><div class="track"><div id="bar" style="width:0%"></div></div>
    <span id="loading" class="small" role="status">正在准备音频…</span></div>
    ${errorBox}<button id="retry" hidden>重新加载</button>
    ${btn(first===1?'开始实验':'继续实验','go',true)}`);
  let ready=false;
  async function load(){
    $('retry').hidden=true;$('error').textContent='';
    const queue=todo.filter(p=>!audio.has(p));
    const worker=async()=>{
      while(queue.length){
        const p=queue.shift();
        try{
          const buf=await ctx.decodeAudioData(await request(p));
          if(!buf.length||!buf.duration)throw Error('empty');
          audio.set(p,buf);
          $('bar').style.width=(100*audio.size/40)+'%';
          $('loading').textContent='已准备 '+audio.size+' / 40 段音频';
        }catch{queue.length=0;return}
      }
    };
    await Promise.all(Array.from({length:4},worker));
    ready=audio.size===40;
    if(!ready){$('error').textContent='音频未加载完整。请检查网络后重试，已完成的回答会保留。';$('retry').hidden=false}
    $('go').disabled=!ready;
    if(ready)$('loading').textContent='音频已就绪';
  }
  $('retry').onclick=load;
  await load();
  await new Promise(resolve=>{
    $('go').onclick=async()=>{
      if(!ready||document.hidden)return;
      $('go').disabled=true;
      try{await unlock();resolve()}catch{$('error').textContent='请检查声音设置，点击按钮重试。';$('go').disabled=false}
    };
  });
}
async function foreground(el){
  if(!document.hidden&&ctx.state==='running')return;
  screen(el,header('已暂停','准备好后继续')+'<p>请确保耳机已连接，页面在前台运行。</p>'+errorBox+btn('继续'));
  await new Promise(resolve=>{$('go').onclick=async()=>{
    try{await unlock();if(!document.hidden)resolve()}catch{$('error').textContent='请检查音频设备。'}
  }});
}
async function question(el,t){
  await foreground(el);
  screen(el,'<div class="fx"><span class="eyebrow">第 '+t.block+' / 3 部分</span><strong>第 '+t.trial_index+' / 60 题</strong></div>'+
    '<div class="track"><div style="width:'+((t.trial_index-1)*100/60)+'%"></div></div>'+
    `<div class="pair">
      <div id="soundA">${bands}<div><strong>语音 A</strong><small id="stateA">等待播放</small></div></div>
      <div id="soundB">${bands}<div><strong>语音 B</strong><small id="stateB">等待播放</small></div></div>
    </div>
    <h2 class="center">哪一段语音是由 AI 生成的？</h2>
    <div class="choices"><button id="A" disabled>A</button><button id="B" disabled>B</button></div>
    <div id="status" class="center small" role="status">请听语音 A</div>`);
  session.pending=t;save();
  const result=await new Promise(resolve=>{
    let active=true,responding=false,hidden=0,opened=0,timer,tick;
    const a=ctx.createBufferSource(),b=ctx.createBufferSource();
    function end(choice='',problem=''){
      if(!active)return;
      active=false;
      const rt=choice?Math.round(performance.now()-opened):'';
      clearTimeout(timer);clearInterval(tick);
      document.removeEventListener('visibilitychange',visibility);
      ctx.removeEventListener('statechange',stateChange);
      for(const source of [a,b]){source.onended=null;try{source.stop()}catch{}source.disconnect()}
      $('A').disabled=$('B').disabled=true;
      resolve({...t,response:choice,rt_ms:rt,playback_error:problem,tab_switch:hidden});
    }
    function visibility(){
      if(document.hidden){hidden=1;if(!responding)end('','page_hidden')}
    }
    function stateChange(){if(!responding&&ctx.state!=='running')end('','audio_interrupted')}
    document.addEventListener('visibilitychange',visibility);
    ctx.addEventListener('statechange',stateChange);
    // Ignore keyboard and programmatic button activation. A trackpad click is a mouse click.
    for(const v of ['A','B']){
      $(v).onclick=e=>{
        if(!e.isTrusted || e.detail<1 || e.button!==0 || (e.pointerType&&e.pointerType!=='mouse'))return;
        if(responding&&!document.hidden)end(v);
      };
    }
    try{
      a.buffer=audio.get(t.audio_A);b.buffer=audio.get(t.audio_B);
      a.connect(ctx.destination);b.connect(ctx.destination);
      const start=ctx.currentTime;
      const second=start+a.buffer.duration+gap;
      const duration=a.buffer.duration+gap+b.buffer.duration;
      $('soundA').classList.add('live');$('stateA').textContent='正在播放';
      a.onended=()=>{
        if(!active||responding)return;
        $('soundA').classList.remove('live');$('stateA').textContent='已播放';$('status').textContent='请听语音 B';
      };
      tick=setInterval(()=>{
        if(ctx.currentTime>=second){
          clearInterval(tick);$('soundA').classList.remove('live');$('soundB').classList.add('live');
          $('stateA').textContent='已播放';$('stateB').textContent='正在播放';$('status').textContent='请听语音 B';
        }
      },25);
      b.onended=()=>{
        if(!active)return;
        if(document.hidden){visibility();return}
        if(ctx.state!=='running'){stateChange();return}
        clearInterval(tick);clearTimeout(timer);
        $('soundA').classList.remove('live');$('soundB').classList.remove('live');
        $('stateA').textContent=$('stateB').textContent='已播放';$('status').textContent='播放完毕，请用鼠标点击 A 或 B';
        $('A').disabled=$('B').disabled=false;
        opened=performance.now();responding=true;
      };
      timer=setTimeout(()=>end('','playback_timeout'),duration*1000+4500);
      if(document.hidden){visibility();return}
      a.start(start);b.start(second);
    }catch{end('','playback_error')}
  });
  session.rows.push(result);session.pending=null;save();
  if(result.playback_error){
    screen(el,header('播放中断','本题未完整播放')+
      '<p>这道题已标记为中断，无需作答。请保持实验页面可见，并检查耳机连接。</p>'+errorBox+btn('继续'));
    await new Promise(resolve=>{$('go').onclick=async()=>{
      try{await unlock();if(!document.hidden)resolve()}catch{$('error').textContent='请检查设备后重试。'}
    }});
  }else{
    $('status').textContent='已记录';
  }
  await sleep(iti);return result;
}
// Each factory returns a jsPsych 8 async plugin scoped to its fixed plan row.
function step(name,task,delay=0){
  return {type:class {
    static info={name,version:'1.0.0',parameters:{},data:{}};
    async trial(el,params,loaded){loaded();return (await task(el))||{}}
  },post_trial_gap:delay};
}
async function run(){
  app.replaceChildren();
  experiment=initJsPsych({display_element:app,use_webaudio:false,auto_update_progress_bar:false});
  const timeline=[];
  for(let b=1;b<=3;b++){
    const left=plan.filter(t=>t.block===b&&t.trial_index>session.rows.length);
    if(!left.length)continue;
    const rest=b>1&&left.length===20;
    timeline.push(step('block-preload',el=>prepare(el,b,rest)));
    for(const t of left)timeline.push(step('speech-pair',el=>question(el,t)));
  }
  await experiment.run(timeline);
  audio.clear();if(ctx)ctx.close().catch(()=>{});
  if(session.rows.length!==60)throw Error('incomplete');
  survey();
}
// The eight items below are displayed together. No task condition or answer key is loaded.
function survey(){
  const cues=['语调变化','声音高低','语速','说话节奏','停顿的位置及长短','发音的清晰度','声音的音色','声音的自然程度','情感表达','呼吸声及其他细微的人声特征','背景噪声','录音音质','直觉','其他'];
  const field=(n,title,content)=>`<fieldset id="q${n}"><legend><span>${n}.</span> ${title}</legend>${content}<div class="issue" role="alert"></div></fieldset>`;
  const radio=(key,answers,style='')=>`<div class="options ${style}">${answers.map(x=>`<label><input type="radio" name="${key}" value="${x}" required><span>${x}</span></label>`).join('')}</div>`;
  const numeric=(key,title,suffix,min,max)=>`<label class="quantity"><input type="text" inputmode="numeric" aria-label="${title}" pattern="[0-9]+" maxlength="3" autocomplete="off" name="${key}" required data-min="${min}" data-max="${max}">${suffix}</label>`;
  screen(app,`<h1>实验后问卷</h1>
    <p>感谢你完成全部听辨任务！请根据你在本次实验中的实际体验，回答以下问题。</p>
    <div class="fx"><span class="small">以下 8 道题均为必答题。</span><span class="eyebrow" id="answered"></span></div>
    <form id="survey" novalidate>
    <h2>第一部分　基本信息</h2>
    ${field(1,'你的性别是？',radio('gender',['男','女','其他','不愿透露']))}
    ${field(2,'你的年龄是？',numeric('age','年龄','岁',1,999))}
    ${field(3,'普通话是否为你的母语？',radio('mandarin_native',['是','否']))}
    ${field(4,'你是否接受过语言学、语音学或语音技术相关的专业训练？',radio('training',['是','否']))}
    ${field(5,'在参加本次实验之前，你是否接触过 AI 生成的语音或声音克隆技术？',radio('clone_experience',['从未接触过','听说过，但不熟悉','偶尔接触','经常接触','有相关研究或专业使用经验'],'stack'))}
    <h2>第二部分　主观感知与判断策略</h2>
    ${field(6,'你认为本次实验的整体难度如何？',radio('difficulty',[1,2,3,4,5,6,7],'scale')+'<div class="fx small"><span>非常容易</span><span>非常困难</span></div>')}
    ${field(7,'你认为自己在本次实验中的正确率大约是多少？',numeric('estimated_accuracy_pct','自我估计正确率','%（0–100 的整数）',0,100))}
    ${field(8,'在判断哪段语音由 AI 生成时，你主要依据哪些特征？（可多选）',`
      <div class="options checklist">${cues.map(c=>`<label><input type="checkbox" name="cues" value="${c}"><span>${c==='其他'?'其他（请说明）':c}</span></label>`).join('')}</div>
      <div id="otherBox" hidden><label>请说明其他判断依据<input name="cues_other" type="text" maxlength="400" disabled></label></div>`)}
    <button class="primary" type="submit">提交问卷并继续</button>
    </form>`);
  const form=$('survey'), other=form.elements.cues_other;
  let attempted=false;
  function validate(){
    const picked=form.querySelector('input[name="cues"][value="其他"]').checked;
    $('otherBox').hidden=!picked;other.disabled=!picked;other.required=picked;
    let errors=[];
    for(const fs of form.querySelectorAll('fieldset')){
      const input=fs.querySelector('input');
      let message='',target=input;
      if(input.type==='text'){
        const val=input.value.trim();
        if(!/^[0-9]{1,3}$/.test(val)||+val<+input.dataset.min||+val>+input.dataset.max)
          message=input.name==='age'?'请用正整数填写年龄。':'请填写 0 至 100 之间的整数。';
      }else if(!fs.querySelector('input:checked')){
        message=fs.id==='q8'?'请至少选择一项。':'请选择一项。';
      }else if(fs.id==='q8'&&picked&&!other.value.trim()){
        message='请说明其他判断依据。';target=other;
      }
      fs.querySelector('.issue').textContent=attempted?message:'';
      if(message)errors.push(target);
    }
    $('answered').textContent='已完成 '+(8-errors.length)+' / 8';
    return errors;
  }
  form.oninput=validate;validate();
  form.onsubmit=e=>{
    e.preventDefault();attempted=true;
    const errors=validate();
    if(errors.length){errors[0].focus();errors[0].closest('fieldset').scrollIntoView({block:'center'});return}
    const f=new FormData(form);
    session.questionnaire={gender:f.get('gender'),age:Number(f.get('age')),mandarin_native:f.get('mandarin_native'),
      training:f.get('training'),clone_experience:f.get('clone_experience'),difficulty:Number(f.get('difficulty')),
      estimated_accuracy_pct:Number(f.get('estimated_accuracy_pct')),cues:f.getAll('cues').join('|'),cues_other:(f.get('cues_other')||'').trim()};
    session.finished_utc=new Date().toISOString();save();finish();
  };
}
function exportCSV(){
  const rows=session.rows.map(r=>({
    participant_id:pid,list_id:Number(pid.slice(1))%2?'A':'B',session_id:session.id,
    ...r,consent_utc:session.consent_utc,finished_utc:session.finished_utc,...session.questionnaire
  }));
  const keys=Object.keys(rows[0]);
  function cell(v){
    let s=String(v??'').replace(/[\r\n]+/g,' ');
    if(/^\s*[=+@-]/.test(s))s="'"+s;
    return '"'+s.replace(/"/g,'""')+'"';
  }
  const lines=[keys,...rows.map(r=>keys.map(k=>r[k]))].map(line=>line.map(cell).join(','));
  const file=new Blob(['\uFEFF',lines.join('\r\n'),'\r\n'],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(file),link=document.createElement('a');
  link.href=url;link.download=pid+'_results.csv';document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function finish(){
  screen(app,`<div class="complete">✓</div><h1>感谢你的参与！</h1>
    <p>你已完成本次实验的全部任务。</p>
    <p>请点击下方按钮下载实验结果文件，并将下载的 CSV 文件发送给邀请你参加实验的研究者。</p>
    ${btn('下载实验结果','download')}
    <p id="hint" role="status" class="small center">${pid}_results.csv</p>
    <h2>请注意</h2><ul class="steps">
    <li>请勿修改文件名称或文件内容。</li>
    <li>实验结果不会自动上传，请务必手动发送文件。</li>
    <li>确认文件下载成功后，即可关闭此页面。</li></ul>
    <p>再次感谢你的时间与支持！</p>`);
  $('download').onclick=()=>{exportCSV();$('hint').textContent='已请求下载。请检查下载文件夹，未找到时可再次点击下载。'};
}
if(location.protocol==='file:')screen(app,header('本地预览','请通过本地服务器打开')+'<p>解压完整项目，在项目文件夹中运行 python3 start.py，再使用自动打开的链接。</p>');
else if(!window.initJsPsych)screen(app,header('加载失败','实验组件缺失')+'<p>请确认项目完整，重新打开链接。</p>');
else intro();
})();
