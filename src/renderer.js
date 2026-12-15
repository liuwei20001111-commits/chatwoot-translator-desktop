const $ = (id) => document.getElementById(id);
const LANGS = [
  ['zh-CN','中文'],['en','English'],['es','Español'],['fr','Français'],
  ['id','Bahasa Indonesia'],['pt','Português'],['tr','Türkçe'],['ar','العربية']
];
let config = { baseUrl:'', token:'', accountId:'1', engine:'google', key:'', libreUrl:'https://libretranslate.com', myLang:'zh-CN', customerLang:'en', auto:true, notify:true };
let conversations = [], activeConversation = null, knownMessageIds = new Set(), pollTimer = null;
let currentMessages = [];
let accountAgents = [], accountTeams = [];
let chatSocket = null, socketReconnectTimer = null, socketReconnectAttempt = 0, socketStopped = false, socketSubscribed = false;
let userPubsubToken = '', currentUserId = null, messagesLoading = false, messagesRefreshQueued = false;
const unreadCounts = Object.create(null), handledRealtimeMessageIds = new Set();
const contactLanguages = JSON.parse(localStorage.getItem('cw-contact-languages') || '{}');
let quickReplies = JSON.parse(localStorage.getItem('cw-quick-replies') || '[]');
let failedSend = null, sendingMessage = false, previewTranslationFailed = false;
function langKey(){return config.accountId+':'+(activeConversation?activeConversation.id:'');}
let detectedCustomerLang = null;
function customerLang(){return contactLanguages[langKey()]||detectedCustomerLang||config.customerLang;}
for (const id of ['myLang','customerLang']) {
  $(id).innerHTML = LANGS.map(([v,n]) => `<option value="${v}">${n}</option>`).join('');
}
$('myLang').value = config.myLang; $('customerLang').value = config.customerLang;


function setStatus(text, ok=false) { $('connectionStatus').textContent = text; $('connectionStatus').style.background = ok ? '#166534' : '#475569'; }

// Persistent embedded Chatwoot browser. Credentials are entered directly into Chatwoot.
const chatwootWebview = $('chatwootWebview');
let browserAllowedOrigin = 'https://app.chatwoot.com';
function setBrowserMode(enabled) {
  $('browserWorkspace').hidden = !enabled;
  $('conversationHead').hidden = enabled;
  $('messages').hidden = enabled;
  $('replyForm').hidden = enabled;
  setStatus(enabled ? '网页登录模式' : (config.token ? 'API 模式' : '未连接'), enabled || Boolean(config.token));
}
function navigateEmbeddedBrowser() {
  const raw=$('browserAddress').value.trim(); let target;
  try { target=new URL(raw); } catch { return alert('请输入有效的 Chatwoot HTTPS 地址。'); }
  if(target.protocol!=='https:')return alert('网页登录模式只允许 HTTPS 地址。');
  browserAllowedOrigin=target.origin;
  chatwootWebview.loadURL(target.toString()).catch(err=>$('browserPageStatus').textContent='网页打开失败：'+err.message);
}
$('openBrowserModeBtn').addEventListener('click',()=>{
  $('browserAddress').value=$('browserUrl').value.trim()||'https://app.chatwoot.com';
  setBrowserMode(true);navigateEmbeddedBrowser();
});
$('returnApiModeBtn').addEventListener('click',()=>setBrowserMode(false));
$('browserGoBtn').addEventListener('click',navigateEmbeddedBrowser);
$('browserAddress').addEventListener('keydown',e=>{if(e.key==='Enter')navigateEmbeddedBrowser();});
$('browserBackBtn').addEventListener('click',()=>{if(chatwootWebview.canGoBack())chatwootWebview.goBack();});
$('browserForwardBtn').addEventListener('click',()=>{if(chatwootWebview.canGoForward())chatwootWebview.goForward();});
$('browserReloadBtn').addEventListener('click',()=>chatwootWebview.reload());
chatwootWebview.addEventListener('will-navigate',e=>{
  try{const u=new URL(e.url);if(u.protocol!=='https:'){e.preventDefault();$('browserPageStatus').textContent='已阻止非 HTTPS 跳转。';} else { browserAllowedOrigin=u.origin; $('browserAddress').value=u.toString(); }}catch{e.preventDefault();}
});
chatwootWebview.addEventListener('new-window',e=>{e.preventDefault();$('browserPageStatus').textContent='已阻止弹出新窗口，请在当前页面继续操作。';});
chatwootWebview.addEventListener('did-start-loading',()=>$('browserPageStatus').textContent='正在加载 Chatwoot…');
chatwootWebview.addEventListener('did-finish-load',()=>{
  $('browserAddress').value=chatwootWebview.getURL();
  $('browserPageStatus').textContent='页面已加载：'+chatwootWebview.getTitle();
});
chatwootWebview.addEventListener('did-fail-load',e=>{if(e.errorCode!==-3)$('browserPageStatus').textContent='加载失败：'+e.errorDescription;});
$('captureBrowserPageBtn').addEventListener('click',async()=>{
  try{
    const snap=await chatwootWebview.executeJavaScript(`(() => {
      const clean = value => String(value || '').replace(/\\s+/g, ' ').trim();
      const visible = node => {
        const r=node.getBoundingClientRect(), s=getComputedStyle(node);
        return r.width>0 && r.height>0 && s.display!=='none' && s.visibility!=='hidden';
      };
      const attr = (node, name) => node.getAttribute(name) || '';
      const path = location.pathname;
      const accountId = path.match(/\\/accounts\\/(\\d+)/)?.[1] || '';
      const conversationId = path.match(/\\/conversations\\/(\\d+)/)?.[1] || '';
      const messageSelectors = ['[data-testid*="message"]','[data-message-id]','[class*="message"]','[class*="Message"]'];
      const seen = new Set(), messages = [];
      for (const selector of messageSelectors) {
        for (const node of document.querySelectorAll(selector)) {
          if (!visible(node) || seen.has(node)) continue;
          seen.add(node);
          const value = clean(node.innerText || node.textContent);
          if (!value || value.length > 1800 || messages.length >= 35) continue;
          const cls = typeof node.className === 'string' ? node.className : '';
          messages.push({
            selector, tag: node.tagName.toLowerCase(), className: cls.slice(0,180),
            testid: attr(node,'data-testid'), messageId: attr(node,'data-message-id'),
            text: value.slice(0,900)
          });
        }
      }
      const composerSelectors = ['textarea','[contenteditable="true"]','[role="textbox"]','[data-testid*="composer"]'];
      const composers = [], composerSeen = new Set();
      for (const selector of composerSelectors) for (const node of document.querySelectorAll(selector)) {
        if (!visible(node) || composerSeen.has(node)) continue;
        composerSeen.add(node);
        composers.push({
          selector, tag: node.tagName.toLowerCase(), role: attr(node,'role'),
          ariaLabel: attr(node,'aria-label'), placeholder: attr(node,'placeholder'),
          className: (typeof node.className==='string'?node.className:'').slice(0,180),
          contenteditable: attr(node,'contenteditable'), testid: attr(node,'data-testid'),
          disabled: Boolean(node.disabled), text: clean(node.innerText || node.value).slice(0,160)
        });
      }
      const buttons = [...document.querySelectorAll('button,[role="button"]')].filter(visible).slice(-35).map(node=>({
        text: clean(node.innerText || node.textContent).slice(0,100),
        ariaLabel: attr(node,'aria-label'), title: attr(node,'title'),
        testid: attr(node,'data-testid'), disabled: Boolean(node.disabled)
      }));
      return {
        title:document.title,url:location.href,accountId,conversationId,
        messages,composers,buttons,
        visibleText:clean(document.body?.innerText).slice(0,6500)
      };
    })()`);
    const lines = [
      '页面：'+snap.title,
      '地址：'+snap.url,
      'Account ID：'+(snap.accountId||'未识别'),
      'Conversation ID：'+(snap.conversationId||'未识别'),
      '',
      '消息候选节点（含系统提示，需结合内容判断）：',
      ...snap.messages.map((x,i)=>'['+(i+1)+'] '+x.selector+' | '+x.tag+' | class='+x.className+' | testid='+x.testid+' | messageId='+x.messageId+'\\n'+x.text),
      '',
      '回复输入框候选：',
      ...snap.composers.map((x,i)=>'['+(i+1)+'] '+JSON.stringify(x)),
      '',
      '可见按钮候选：',
      ...snap.buttons.map((x,i)=>'['+(i+1)+'] '+JSON.stringify(x)),
      '',
      '页面可见文本：',
      snap.visibleText
    ];
    $('browserPageCapture').value=lines.join('\\n');
    $('browserPageStatus').textContent='会话诊断读取完成；内容仅显示在本机，不会上传或发送。';
  }catch(err){$('browserPageStatus').textContent='读取失败：'+err.message;}
});
$('clearBrowserCaptureBtn').addEventListener('click',()=>{$('browserPageCapture').value='';$('browserPageStatus').textContent='已清空本地读取结果。';});

function api(path, method='GET', body) {
  return window.desktop.request({
    url: config.baseUrl.replace(/\/$/,'') + path,
    method, headers: { api_access_token: config.token, 'Content-Type':'application/json' },
    body
  });
}
function applySettings() {
  config.engine = $('engine').value; config.key = $('translationKey').value;
  config.libreUrl = $('libreUrl').value || 'https://libretranslate.com';
  config.myLang = $('myLang').value; config.customerLang = $('customerLang').value;
  config.auto = $('autoTranslate').checked; config.notify = $('desktopNotify').checked;
  $('translationPreview').textContent = '翻译设置已应用';
}
async function translateDetails(text, source, target) {
  if (!text || (source !== 'auto' && source === target)) return {text:text,detected:null};
  try {
    if (config.engine === 'google') {
      if (!config.key) throw new Error('请填写 Google Cloud Translation API Key');
      const body={q:text,target:target,format:'text'}; if(source!=='auto') body.source=source;
      const r=await window.desktop.request({url:'https://translation.googleapis.com/language/translate/v2?key='+encodeURIComponent(config.key),method:'POST',headers:{'Content-Type':'application/json'},body:body});
      const item=r.data?.translations?.[0]||{}; return {text:item.translatedText||text,detected:item.detectedSourceLanguage||null};
    }
    if(config.engine==='deepl'){
      if(!config.key) throw new Error('请填写 DeepL API Key');
      const body={text:[text],target_lang:target.toUpperCase().split('-')[0]}; if(source!=='auto') body.source_lang=source.toUpperCase().split('-')[0];
      const free=config.key.endsWith(':fx');
      const r=await window.desktop.request({url:free?'https://api-free.deepl.com/v2/translate':'https://api.deepl.com/v2/translate',method:'POST',headers:{Authorization:'DeepL-Auth-Key '+config.key,'Content-Type':'application/json'},body:body});
      const item=r.translations?.[0]||{}; return {text:item.text||text,detected:item.detected_source_language?.toLowerCase()||null};
    }
    const r=await window.desktop.request({url:config.libreUrl.replace(/\/$/,'')+'/translate',method:'POST',headers:{'Content-Type':'application/json'},body:{q:text,source:source==='auto'?'auto':source,target:target,format:'text'}});
    return {text:r.translatedText||text,detected:null};
  }catch(e){console.error('Translation failed:',e);return {text:'翻译失败：'+e.message,detected:null,error:e.message};}
}
async function translate(text,source,target){return (await translateDetails(text,source,target)).text;}

function renderConversations() {
  const query = ($('conversationSearch')?.value || '').trim().toLowerCase();
  const status = $('conversationStatus')?.value || 'all';
  const filtered = conversations.filter(c => {
    const title = c.meta?.sender?.name || c.contact?.name || c.meta?.assignee?.name || ('会话 #'+c.id);
    const haystack = [title,c.id,c.contact?.email,c.contact?.phone_number].join(' ').toLowerCase();
    return (!query || haystack.includes(query)) && (status === 'all' || c.status === status);
  });
  $('conversationList').innerHTML = filtered.map(c => {
    const title = c.meta?.sender?.name || c.contact?.name || c.meta?.assignee?.name || ('会话 #'+c.id);
    const unread = Object.prototype.hasOwnProperty.call(unreadCounts,c.id) ? unreadCounts[c.id] : (c.unread_count||0);
    const priority = c.priority ? ({urgent:'紧急',high:'高',medium:'普通',low:'低'}[c.priority] || c.priority) : '普通优先级';
    const owner = c.meta?.assignee?.name || c.meta?.team?.name || '未分配';
    return `<div class="conversation-item ${activeConversation?.id===c.id?'active':''}" data-id="${c.id}"><strong>${escapeHtml(title)}${unread>0?'<span class="unread-badge">'+unread+'</span>':''}</strong><small>#${c.id} · ${escapeHtml(c.status||'open')} · ${escapeHtml(priority)}</small><small class="conversation-owner">${escapeHtml(owner)}</small></div>`;
  }).join('') || '<p class="empty">暂无会话</p>';
  document.querySelectorAll('.conversation-item').forEach(el => el.addEventListener('click',()=>selectConversation(Number(el.dataset.id))));
}
function escapeHtml(s='') { return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
async function loadConversations() {
  const data = await api(`/api/v1/accounts/${encodeURIComponent(config.accountId)}/conversations?status=all&assignee_type=all`);
  conversations = data.data?.payload || data.payload || [];
  renderConversations();
}

function collectionFromResponse(data){
  if(Array.isArray(data))return data;
  if(Array.isArray(data?.data))return data.data;
  if(Array.isArray(data?.payload))return data.payload;
  if(Array.isArray(data?.data?.payload))return data.data.payload;
  return [];
}
async function loadAssignees(){
  const [agentsResponse,teamsResponse]=await Promise.all([
    api('/api/v1/accounts/'+encodeURIComponent(config.accountId)+'/agents'),
    api('/api/v1/accounts/'+encodeURIComponent(config.accountId)+'/teams')
  ]);
  accountAgents=collectionFromResponse(agentsResponse);
  accountTeams=collectionFromResponse(teamsResponse);
  const agentSelect=$('assigneeId'),teamSelect=$('teamId');
  agentSelect.innerHTML='<option value="">不指定客服</option>'+accountAgents.map(a=>{
    const label=a.name||a.available_name||a.email||('客服 #'+a.id);
    return '<option value="'+escapeHtml(a.id)+'">'+escapeHtml(label)+'</option>';
  }).join('');
  teamSelect.innerHTML='<option value="">不指定团队</option>'+accountTeams.map(t=>'<option value="'+escapeHtml(t.id)+'">'+escapeHtml(t.name||('团队 #'+t.id))+'</option>').join('');
  agentSelect.disabled=false;teamSelect.disabled=false;
}
async function selectConversation(id) {
  activeConversation = conversations.find(c=>c.id===id); if (!activeConversation) return;
  detectedCustomerLang = null;
  currentMessages = []; $('exportMessagesBtn').disabled = true;
  unreadCounts[id]=0;
  knownMessageIds.clear();
  $('conversationTitle').textContent = activeConversation.meta?.sender?.name || activeConversation.contact?.name || '会话 #'+id;
  $('conversationMeta').textContent = 'Conversation ID: '+id;
  $('conversationActionStatus').value = activeConversation.status || 'open';
  $('assigneeId').value = activeConversation.meta?.assignee?.id || activeConversation.assignee_id || '';
  $('teamId').value = activeConversation.meta?.team?.id || activeConversation.team_id || '';
  $('conversationPriority').value = activeConversation.priority || '';
  $('conversationActionStatus').disabled = false; $('updateStatusBtn').disabled = false; $('assigneeId').disabled = accountAgents.length===0; $('teamId').disabled = accountTeams.length===0; $('assignConversationBtn').disabled = false; $('conversationPriority').disabled = false; $('updatePriorityBtn').disabled = false;
  renderContactLanguage();
  $('replyText').disabled = false; $('sendBtn').disabled = false; $('sendTranslatedBtn').disabled = false; $('translatedReply').disabled = false; $('previewTranslationBtn').disabled = false; $('refreshMessagesBtn').disabled = false;
  renderConversations(); await loadMessages();
}
function messageHtml(m, translated) {
  const outgoing = m.message_type === 'outgoing' || m.message_type === 1;
  const body = m.content || m.processed_message_content || '';
  return `<article class="message ${outgoing?'outgoing':''}"><div class="meta">${outgoing?'我方':'客户'} · ${escapeHtml(m.created_at||'')}</div><div>${escapeHtml(body)}</div>${translated && translated!==body ? '<div class="translation">'+escapeHtml(translated)+'</div>':''}</article>`;
}
async function loadMessages() {
  if (!activeConversation) return;
  if (messagesLoading) { messagesRefreshQueued = true; return; }
  messagesLoading = true;
  const requestedConversationId = activeConversation.id;
  try {
  const data = await api(`/api/v1/accounts/${encodeURIComponent(config.accountId)}/conversations/${requestedConversationId}/messages`);
  if (!activeConversation || activeConversation.id !== requestedConversationId) return;
  const list = data.payload || data.data?.payload || [];
  currentMessages = list.slice();
  const html = [];
  for (const m of list) {
    const body = m.content || '';
    const isOutgoing = m.message_type === 'outgoing' || m.message_type === 1;
    let translated='';
    if(config.auto && body){
      if(isOutgoing) translated=await translate(body,config.myLang,customerLang());
      else {
        const source=contactLanguages[langKey()]||'auto';
        const result=await translateDetails(body,source,config.myLang); translated=result.text;
        if(result.detected){const found=LANGS.find(([code])=>code.toLowerCase()===result.detected.toLowerCase());if(found){detectedCustomerLang=found[0];$('detectedLanguageLabel').textContent='最近识别：'+found[1];}}
      }
    }
    html.push(messageHtml(m,translated));
    if (m.id && !knownMessageIds.has(m.id)) {
      if (knownMessageIds.size && !isOutgoing && config.notify) await window.desktop.notify({title:'Chatwoot 新消息',body:(body||'').slice(0,120)});
      knownMessageIds.add(m.id);
    }
  }
  if (!activeConversation || activeConversation.id !== requestedConversationId) return;
  $('messages').innerHTML = html.join('') || '<div class="welcome">此会话暂无消息</div>';
  $('exportMessagesBtn').disabled = !currentMessages.length;
  $('messages').scrollTop = $('messages').scrollHeight;
  } finally {
    messagesLoading = false;
    if (messagesRefreshQueued && activeConversation) { messagesRefreshQueued = false; Promise.resolve().then(() => loadMessages().catch(console.error)); }
  }
}
function cableUrl(){
  const u=new URL(config.baseUrl); u.protocol=u.protocol==='https:'?'wss:':'ws:';
  u.pathname=u.pathname.replace(/\/$/,'')+'/cable'; u.search=''; u.hash=''; return u.toString();
}
function stopChatSocket(){
  socketStopped=true; socketSubscribed=false;
  if(socketReconnectTimer){clearTimeout(socketReconnectTimer);socketReconnectTimer=null;}
  if(chatSocket){try{chatSocket.close();}catch{} chatSocket=null;}
}
function scheduleSocketReconnect(){
  if(socketStopped||!userPubsubToken)return;
  if(socketReconnectTimer)clearTimeout(socketReconnectTimer);
  const delay=Math.min(30000,1000*Math.pow(2,Math.min(socketReconnectAttempt++,5)));
  setStatus('实时连接断开，正在重连…');
  socketReconnectTimer=setTimeout(()=>openChatSocket(),delay);
}
function handleChatEvent(payload){
  const event=payload?.event; const data=payload?.data||{};
  if(event==='message.created'||event==='message.updated'){
    const conversationId=Number(data.conversation_id||data.conversation?.id||data.conversation?.display_id||0);
    if(event==='message.created' && (data.message_type==='incoming'||data.message_type===0) && conversationId && (!activeConversation || conversationId!==Number(activeConversation.id))){
      const messageKey=String(data.id||data.source_id||conversationId+':'+(data.created_at||''));
      if(!handledRealtimeMessageIds.has(messageKey)){
        handledRealtimeMessageIds.add(messageKey);
        unreadCounts[conversationId]=(unreadCounts[conversationId]||0)+1;
        if(config.notify) window.desktop.notify({title:'Chatwoot 新消息',body:(data.content||'收到一条新消息').slice(0,120)}).catch(console.error);
      }
      renderConversations();
    }
    loadConversations().catch(console.error);
    if(activeConversation && (!conversationId||conversationId===Number(activeConversation.id))) loadMessages().catch(console.error);
  } else if(event==='conversation.created'||event==='conversation.status_changed'||event==='conversation.updated'){
    loadConversations().catch(console.error);
    if(activeConversation && Number(data.id)===Number(activeConversation.id)) loadMessages().catch(console.error);
  }
}
function openChatSocket(){
  if(socketStopped||!userPubsubToken)return;
  try{
    if(chatSocket){try{chatSocket.close();}catch{}}
    chatSocket=new WebSocket(cableUrl());
    chatSocket.onopen=()=>{
      const identifier={channel:'RoomChannel',pubsub_token:userPubsubToken,account_id:Number(config.accountId),user_id:Number(currentUserId)};
      chatSocket.send(JSON.stringify({command:'subscribe',identifier:JSON.stringify(identifier)}));
    };
    chatSocket.onmessage=(event)=>{
      let packet;try{packet=JSON.parse(event.data);}catch{return;}
      if(packet.type==='welcome')return;
      if(packet.type==='confirm_subscription'){socketSubscribed=true;socketReconnectAttempt=0;setStatus('已连接 · 实时同步',true);return;}
      if(packet.type==='reject_subscription'){socketSubscribed=false;setStatus('实时订阅被拒绝，使用备用同步');return;}
      if(packet.type==='ping')return;
      if(packet.message)handleChatEvent(packet.message);
    };
    chatSocket.onerror=()=>{socketSubscribed=false;};
    chatSocket.onclose=()=>{socketSubscribed=false;if(!socketStopped)scheduleSocketReconnect();};
  }catch(e){console.error('Chatwoot WebSocket error:',e);scheduleSocketReconnect();}
}
async function startRealtime(profile){
  stopChatSocket(); socketStopped=false;
  userPubsubToken=profile?.pubsub_token||profile?.data?.pubsub_token||'';
  currentUserId=profile?.id||profile?.data?.id||null;
  if(!userPubsubToken||!currentUserId){setStatus('已连接 · 轮询同步',true);return false;}
  socketReconnectAttempt=0;openChatSocket();return true;
}
window.addEventListener('beforeunload',stopChatSocket);
$('connectBtn').addEventListener('click', async () => {
  stopChatSocket();
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  activeConversation = null; knownMessageIds.clear(); messagesRefreshQueued = false;
  $('messages').innerHTML = '<div class="welcome">正在连接工作区…</div>';
  $('conversationTitle').textContent = '选择一个会话'; $('conversationMeta').textContent = '会话消息将在这里显示';
  $('replyText').disabled = true; $('translatedReply').disabled = true; $('sendBtn').disabled = true; $('sendTranslatedBtn').disabled = true; $('retrySendBtn').disabled = true;
  $('conversationActionStatus').disabled = true; $('updateStatusBtn').disabled = true; $('assigneeId').disabled = true; $('teamId').disabled = true; $('assignConversationBtn').disabled = true; $('conversationPriority').disabled = true; $('updatePriorityBtn').disabled = true;
  setStatus('正在连接…');
  config.baseUrl = $('baseUrl').value.trim(); config.token = $('apiToken').value.trim(); config.accountId = $('accountId').value.trim();
  if (!config.baseUrl || !config.token || !config.accountId) return alert('请填写 Chatwoot 地址、Account ID 和 API Token');
  if (!/^\d+$/.test(config.accountId)) return alert('Account ID 必须是数字');
  applySettings();
  try {
    const profile=await api('/api/v1/profile');
    setStatus('已连接',true);
    await startRealtime(profile);
    try{await loadAssignees();}catch(e){console.error('Unable to load agents/teams:',e);$('sendStatus').textContent='客服/团队名单读取失败：'+e.message;}
    $('loadConversationsBtn').disabled = false;
    $('conversationSearch').disabled = false; $('conversationStatus').disabled = false; $('quickReplySelect').disabled = false; $('addQuickReplyBtn').disabled = false;
    await loadConversations();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async()=>{try{await loadConversations();if(activeConversation)await loadMessages();}catch(e){console.error(e);}},60000);
  } catch(e) { setStatus('连接失败'); alert('连接失败：'+e.message); }
});
$('saveSettingsBtn').addEventListener('click',applySettings);
async function loadTranslationKey(engine=$('engine').value){
  if(!['google','deepl'].includes(engine)){ $('translationKeyStatus').textContent='LibreTranslate 无需此处保存 API Key'; return; }
  try{
    const key=await window.desktop.getTranslationKey(engine);
    $('translationKey').value=key||'';
    config.key=key||'';
    $('translationKeyStatus').textContent=key?'已从系统加密存储载入 '+(engine==='google'?'Google':'DeepL')+' 密钥':'尚未保存 '+(engine==='google'?'Google':'DeepL')+' 密钥';
  }catch(e){$('translationKeyStatus').textContent='读取密钥失败：'+e.message;}
}
$('engine').addEventListener('change',()=>loadTranslationKey().catch(console.error));
$('saveTranslationKeyBtn').addEventListener('click',async()=>{
  const engine=$('engine').value;
  if(!['google','deepl'].includes(engine))return alert('LibreTranslate 不需要 API Key。');
  const key=$('translationKey').value.trim();
  if(!key)return alert('请先填写 API Key。');
  try{
    await window.desktop.saveTranslationKey(engine,key);
    config.engine=engine;config.key=key;
    $('translationKeyStatus').textContent='已使用 Windows 系统加密保存';
    alert('翻译 API Key 已加密保存。');
  }catch(e){$('translationKeyStatus').textContent='保存失败：'+e.message;alert('保存失败：'+e.message);}
});
$('clearTranslationKeyBtn').addEventListener('click',async()=>{
  const engine=$('engine').value;
  if(!['google','deepl'].includes(engine))return alert('当前引擎没有可删除的 API Key。');
  if(!confirm('确定删除本机保存的 '+engine+' API Key 吗？'))return;
  try{
    await window.desktop.saveTranslationKey(engine,'');
    $('translationKey').value='';config.key='';
    $('translationKeyStatus').textContent='已删除本机保存的密钥';
  }catch(e){alert('删除失败：'+e.message);}
});
loadTranslationKey().catch(console.error);
$('loadConversationsBtn').addEventListener('click',()=>loadConversations().catch(e=>alert(e.message)));
$('conversationSearch')?.addEventListener('input',renderConversations);
$('conversationStatus')?.addEventListener('change',renderConversations);
function renderQuickReplies(){
  const select=$('quickReplySelect'); if(!select)return;
  select.innerHTML='<option value="">选择快捷回复</option>'+quickReplies.map((item,i)=>'<option value="'+i+'">'+escapeHtml(item.title)+'</option>').join('');
}
function manageQuickReplies(){
  const action=prompt('输入操作：add 添加，delete 删除，import 导入 JSON，export 导出 JSON，cancel 取消','add');
  if(!action||action==='cancel')return;
  if(action==='export'){
    prompt('复制以下 JSON 备份快捷回复模板：',JSON.stringify(quickReplies,null,2)); return;
  }else if(action==='import'){
    const raw=prompt('粘贴快捷回复 JSON：'); if(!raw)return;
    try{const parsed=JSON.parse(raw);if(!Array.isArray(parsed)||parsed.some(x=>!x||typeof x.title!=='string'||typeof x.content!=='string'))throw new Error('格式不正确');quickReplies=parsed;}
    catch(e){return alert('导入失败：'+e.message);}
  }else if(action==='add'){
    const title=prompt('模板名称，例如：欢迎语'); if(!title)return;
    const content=prompt('模板内容：'); if(!content)return;
    quickReplies.push({title:title.trim(),content:content.trim()});
  }else if(action==='delete'){
    if(!quickReplies.length)return alert('目前没有快捷回复模板。');
    const list=quickReplies.map((x,i)=>(i+1)+'. '+x.title).join('\n');
    const n=Number(prompt('输入要删除的模板编号：\n'+list));
    if(!Number.isInteger(n)||n<1||n>quickReplies.length)return;
    quickReplies.splice(n-1,1);
  }else{return alert('请输入 add、delete、import、export 或 cancel。');}
  localStorage.setItem('cw-quick-replies',JSON.stringify(quickReplies)); renderQuickReplies();
}
$('quickReplySelect')?.addEventListener('change',e=>{
  const item=quickReplies[Number(e.target.value)]; if(item){$('replyText').value=item.content;$('replyText').focus();}
});
$('addQuickReplyBtn')?.addEventListener('click',manageQuickReplies);
renderQuickReplies();


$('refreshMessagesBtn').addEventListener('click',()=>loadMessages().catch(e=>alert(e.message)));
function exportConversationMessages(){
  if(!activeConversation || !currentMessages.length)return alert('当前会话没有可导出的聊天记录。');
  const rows=[['会话ID','消息ID','时间','方向','发送者','消息内容']];
  for(const m of currentMessages){
    const outgoing=m.message_type==='outgoing'||m.message_type===1;
    rows.push([activeConversation.id,m.id||'',m.created_at||'',outgoing?'我方':'客户',m.sender?.name||'',m.content||m.processed_message_content||'']);
  }
  const csv='\uFEFF'+rows.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob); const link=document.createElement('a');
  link.href=url; link.download='chatwoot-conversation-'+activeConversation.id+'.csv';
  document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
  $('sendStatus').textContent='聊天记录 CSV 已导出';
}
$('exportMessagesBtn')?.addEventListener('click',exportConversationMessages);


$('updateStatusBtn')?.addEventListener('click',async()=>{
  if(!activeConversation)return;
  const status=$('conversationActionStatus').value;
  const id=activeConversation.id;
  $('updateStatusBtn').disabled=true;
  try{
    await api('/api/v1/accounts/'+encodeURIComponent(config.accountId)+'/conversations/'+id+'/toggle_status','POST',{status});
    const item=conversations.find(c=>Number(c.id)===Number(id));
    if(item)item.status=status;
    if(activeConversation?.id===id)activeConversation.status=status;
    renderConversations();
    $('sendStatus').textContent='会话状态已更新';
  }catch(e){alert('更新会话状态失败：'+e.message);}
  finally{$('updateStatusBtn').disabled=!activeConversation;}
});
$('assignConversationBtn')?.addEventListener('click',async()=>{
  if(!activeConversation)return;
  const assigneeRaw=$('assigneeId').value, teamRaw=$('teamId').value;
  if(assigneeRaw&&teamRaw)return alert('Chatwoot 分配接口在同时提供客服 ID 时会忽略团队 ID。请只选择客服或团队其中一项，再执行分配。');
  if(!assigneeRaw&&!teamRaw)return alert('请先选择要分配的客服或团队。');
  const body=assigneeRaw?{assignee_id:Number(assigneeRaw)}:{team_id:Number(teamRaw)};
  const id=activeConversation.id;
  $('assignConversationBtn').disabled=true;
  try{
    await api('/api/v1/accounts/'+encodeURIComponent(config.accountId)+'/conversations/'+id+'/assignments','POST',body);
    await loadConversations();
    activeConversation=conversations.find(c=>Number(c.id)===Number(id))||activeConversation;
    $('assigneeId').value=activeConversation.meta?.assignee?.id||'';
    $('teamId').value=activeConversation.meta?.team?.id||'';
    $('sendStatus').textContent='会话分配已更新';
    $('conversationMeta').textContent='Conversation ID: '+id+' · 分配已更新';
  }catch(e){alert('分配会话失败：'+e.message);}
  finally{$('assignConversationBtn').disabled=!activeConversation;}
});
$('updatePriorityBtn')?.addEventListener('click',async()=>{
  if(!activeConversation)return;
  const priority=$('conversationPriority').value||null;
  const id=activeConversation.id;
  $('updatePriorityBtn').disabled=true;
  try{
    await api('/api/v1/accounts/'+encodeURIComponent(config.accountId)+'/conversations/'+id+'/toggle_priority','POST',{priority});
    const item=conversations.find(c=>Number(c.id)===Number(id));
    if(item)item.priority=priority;
    if(activeConversation?.id===id)activeConversation.priority=priority;
    $('sendStatus').textContent=priority?'会话优先级已更新':'已清除会话优先级';
    renderConversations();
  }catch(e){alert('更新优先级失败：'+e.message);}
  finally{$('updatePriorityBtn').disabled=!activeConversation;}
});

async function sendMessageContent(content, conversationId, source){
  if(sendingMessage)return;
  sendingMessage=true;
  $('sendBtn').disabled=true; $('sendTranslatedBtn').disabled=true; $('retrySendBtn').disabled=true;
  $('sendStatus').textContent='正在发送…'; $('sendStatus').className='send-status sending';
  try{
    await api(`/api/v1/accounts/${encodeURIComponent(config.accountId)}/conversations/${conversationId}/messages`,'POST',{content,message_type:'outgoing',private:false});
    failedSend=null;
    $('retrySendBtn').disabled=true;
    $('sendStatus').textContent='发送成功'; $('sendStatus').className='send-status success';
    if(activeConversation?.id===conversationId){
      $('replyText').value=''; $('translatedReply').value='';
      await loadMessages();
    }
    return true;
  }catch(err){
    failedSend={content,conversationId,source};
    $('retrySendBtn').disabled=false;
    $('sendStatus').textContent='发送失败：'+err.message+'（请确认 Chatwoot 中没有重复消息后再重试）';
    $('sendStatus').className='send-status failed';
    return false;
  }finally{
    sendingMessage=false;
    $('sendBtn').disabled=!activeConversation; $('sendTranslatedBtn').disabled=!activeConversation;
  }
}
$('replyForm').addEventListener('submit',async e=>{
  e.preventDefault(); const content=$('replyText').value.trim(); if(!content||!activeConversation)return;
  await sendMessageContent(content,activeConversation.id,'original');
});

async function refreshProfiles(selectedId='') {
  const profiles = await window.desktop.listProfiles();
  $('profileSelect').innerHTML = '<option value="">选择已保存账号</option>' + profiles.map(p => '<option value="'+escapeHtml(p.id)+'">'+escapeHtml(p.name)+' · Account '+escapeHtml(p.accountId)+'</option>').join('');
  if (selectedId) $('profileSelect').value = selectedId;
}
$('saveProfileBtn').addEventListener('click', async () => {
  const p = {id:$('profileSelect').value || undefined,name:$('profileName').value,baseUrl:$('baseUrl').value.trim(),accountId:$('accountId').value.trim(),token:$('apiToken').value.trim()};
  try { const saved = await window.desktop.saveProfile(p); await refreshProfiles(saved.id); alert('账号已加密保存。'); } catch(e) { alert('保存失败：'+e.message); }
});
$('loadProfileBtn').addEventListener('click', async () => {
  const id = $('profileSelect').value; if (!id) return alert('请先选择一个已保存账号。');
  try { const p = await window.desktop.getProfile(id); $('profileName').value=p.name; $('baseUrl').value=p.baseUrl; $('accountId').value=p.accountId; $('apiToken').value=p.token; $('connectBtn').click(); } catch(e) { alert('载入失败：'+e.message); }
});
$('deleteProfileBtn').addEventListener('click', async () => {
  const id = $('profileSelect').value; if (!id) return alert('请先选择一个已保存账号。');
  if (!confirm('确定删除这个已保存账号吗？')) return;
  try { await window.desktop.deleteProfile(id); await refreshProfiles(); $('profileName').value=''; $('apiToken').value=''; } catch(e) { alert('删除失败：'+e.message); }
});
refreshProfiles().catch(e => console.error('Saved profiles unavailable:',e));
function renderContactLanguage(){
  const select=$('contactLanguage'); if(!select)return;
  const current=contactLanguages[langKey()]||'auto';
  select.innerHTML='<option value="auto">自动识别</option>'+LANGS.map(x=>'<option value="'+x[0]+'">'+x[1]+'</option>').join('');
  select.value=current;
}
$('contactLanguage')?.addEventListener('change',e=>{
  if(e.target.value==='auto') delete contactLanguages[langKey()]; else contactLanguages[langKey()]=e.target.value;
  localStorage.setItem('cw-contact-languages',JSON.stringify(contactLanguages));
});
async function previewTranslation(){
  const text=$('replyText').value.trim(); if(!text)return alert('请先输入回复内容。');
  applySettings(); const result=await translateDetails(text,config.myLang,customerLang());
  previewTranslationFailed=Boolean(result.error);
  $('translatedReply').value=result.text;
  $('translationPreview').textContent=result.error?'翻译失败，请检查 API Key、网络或服务额度后重试。':'译文已生成，可手动修改。';
  $('sendStatus').textContent=result.error?'翻译失败：'+result.error:'翻译完成';
  $('sendStatus').className=result.error?'send-status failed':'send-status success';
}
$('previewTranslationBtn')?.addEventListener('click',()=>previewTranslation().catch(e=>alert('翻译失败：'+e.message)));
$('translatedReply')?.addEventListener('input',()=>{previewTranslationFailed=false;});
$('sendTranslatedBtn')?.addEventListener('click',async()=>{
  const content=$('translatedReply').value.trim(); if(!content)return alert('请先生成或填写译文。');
  if(previewTranslationFailed)return alert('当前译文生成失败，请重新翻译，或手动修改译文后再发送。');
  if(!activeConversation)return;
  await sendMessageContent(content,activeConversation.id,'translated');
});
$('retrySendBtn')?.addEventListener('click',async()=>{
  if(!failedSend||sendingMessage)return;
  const pending=failedSend;
  $('sendStatus').textContent='正在重试…';
  await sendMessageContent(pending.content,pending.conversationId,pending.source);
});
