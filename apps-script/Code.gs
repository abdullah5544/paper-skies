/**
 * ============================================================
 * PAPER SKIES — Backend v4 (Google Apps Script)
 * ============================================================
 * Storage : Google Sheet ("messages" tab, auto-created, v3 sheets upgrade in place)
 * Expiry  : notes older than 7 days are hidden, then pruned
 * Safety  : multilingual contact/solicitation guard, 3 reports → hidden
 * Speed   : list is cached 15s; writes are locked so counters never collide
 * Translate: free built-in Google Translate (Claude if ANTHROPIC_API_KEY is set)
 *
 * UPDATE (keeps the same /exec URL):
 *   Paste this file over the old one → Save →
 *   Deploy → Manage deployments → ✏️ → Version: New version → Deploy
 * ============================================================
 */

const WEEK_MS      = 7 * 24 * 60 * 60 * 1000;
const MAX_TEXT     = 500;
const MAX_LIST     = 220;
const REPORT_LIMIT = 3;
const KINDS        = ['hug', 'metoo', 'alone', 'proud'];
const MODEL_       = 'claude-haiku-4-5-20251001';
// columns:          A    B      C      D      E    F      G         H       I
const HEADER       = ['id','text','lang','mood','ts','hugs','reports','views','reactions'];

/* ---------------- entry points ---------------- */
function doGet(e){ return handle_((e && e.parameter) || {}); }
function doPost(e){
  let body = {};
  try{ body = JSON.parse(e.postData.contents); }catch(err){}
  return handle_(body);
}
function handle_(req){
  const action = String(req.action || 'list');
  try{
    if(action === 'list')      return json_(list_());
    if(action === 'add')       return json_(add_(req));
    if(action === 'react')     return json_(react_(req));
    if(action === 'hug')       return json_(react_({id:req.id, kind:'hug'}));
    if(action === 'view')      return json_(bump_(req.id, 8));
    if(action === 'report')    return json_(report_(req));
    if(action === 'translate') return json_(translate_(req));
    if(action === 'ping')      return json_({ok:true, v:4});
    return json_({error:'unknown action'});
  }catch(err){
    return json_({error: String(err && err.message || err)});
  }
}
function json_(o){
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- sheet ---------------- */
function book_(){
  // works bound to a Sheet, or standalone (creates and remembers its own Sheet)
  let ss = null;
  try{ ss = SpreadsheetApp.getActiveSpreadsheet(); }catch(e){}
  if(ss) return ss;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if(id){ try{ return SpreadsheetApp.openById(id); }catch(e){} }
  ss = SpreadsheetApp.create('Paper Skies — notes');
  props.setProperty('SHEET_ID', ss.getId());
  return ss;
}
function setup(){ sheet_(); Logger.log(book_().getUrl()); }

function sheet_(){
  const ss = book_();
  let sh = ss.getSheetByName('messages');
  if(!sh){
    sh = ss.insertSheet('messages');
    sh.appendRow(HEADER);
    sh.setFrozenRows(1);
  }else if(sh.getLastColumn() < HEADER.length){
    sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER]);   // upgrade a v3 sheet
  }
  return sh;
}
function rowOf_(sh, id){
  if(!id) return -1;
  const hit = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : -1;
}
function withLock_(fn){
  const lock = LockService.getScriptLock();
  lock.waitLock(8000);
  try{ return fn(); } finally { lock.releaseLock(); }
}
function parseR_(json, hugs){
  let r = {};
  try{ r = json ? JSON.parse(json) : {}; }catch(e){ r = {}; }
  KINDS.forEach(function(k){ r[k] = Number(r[k]) || 0; });
  if(!json && hugs) r.hug = Number(hugs) || 0;                 // rows from before v4
  return r;
}
function invalidate_(){ CacheService.getScriptCache().remove('list4'); }

/* ---------------- list (cached 15s) ---------------- */
function list_(){
  const cache = CacheService.getScriptCache();
  const hit = cache.get('list4');
  if(hit) return JSON.parse(hit);

  const sh = sheet_();
  const rows = sh.getDataRange().getValues();
  const now = Date.now();
  const out = [];
  let expired = 0;
  for(let i = 1; i < rows.length; i++){
    const row = rows[i];
    const ts = Number(row[4]);
    if(!row[0] || !ts) continue;
    if(now - ts > WEEK_MS){ expired++; continue; }
    if((Number(row[6]) || 0) >= REPORT_LIMIT) continue;
    const r = parseR_(row[8], row[5]);
    out.push({ id:String(row[0]), t:String(row[1]), l:String(row[2]), m:String(row[3]), ts:ts,
               h: r.hug, v: Number(row[7]) || 0, r: r });
  }
  if(expired > 25) withLock_(function(){ prune_(sh); });

  const total = Number(PropertiesService.getScriptProperties().getProperty('TOTAL') || 0);
  const res = {ok:true, v:4, total: Math.max(total, out.length), messages: out.slice(-MAX_LIST)};
  const s = JSON.stringify(res);
  if(s.length < 95000) cache.put('list4', s, 15);
  return res;
}
function prune_(sh){
  const rows = sh.getDataRange().getValues();
  const now = Date.now();
  for(let i = rows.length - 1; i >= 1; i--){
    if(now - Number(rows[i][4]) > WEEK_MS) sh.deleteRow(i + 1);
  }
}

/* ---------------- writes ---------------- */
function add_(req){
  const text = String(req.text || '').trim().slice(0, MAX_TEXT);
  if(text.length < 2) return {error:'empty'};
  if(findPII_(text))  return {error:'pii'};
  const id = Utilities.getUuid().replace(/-/g,'').slice(0, 10);
  const ts = Date.now();
  withLock_(function(){
    const sh = sheet_();
    if(sh.getLastRow() > 1500) prune_(sh);
    sh.appendRow([id, text, String(req.lang || 'en').slice(0, 8), String(req.mood || '').slice(0, 4), ts, 0, 0, 0, '']);
    const props = PropertiesService.getScriptProperties();
    props.setProperty('TOTAL', String(Number(props.getProperty('TOTAL') || 0) + 1));
  });
  invalidate_();
  return {ok:true, id:id, ts:ts};
}

function react_(req){
  const kind = KINDS.indexOf(String(req.kind)) > -1 ? String(req.kind) : 'hug';
  return withLock_(function(){
    const sh = sheet_();
    const row = rowOf_(sh, req.id);
    if(row < 2) return {error:'not found'};
    const vals = sh.getRange(row, 6, 1, 4).getValues()[0];   // F..I
    const r = parseR_(vals[3], vals[0]);
    r[kind]++;
    sh.getRange(row, 6).setValue(r.hug);
    sh.getRange(row, 9).setValue(JSON.stringify(r));
    return {ok:true, r:r};
  });
}

function bump_(id, col){
  return withLock_(function(){
    const sh = sheet_();
    const row = rowOf_(sh, id);
    if(row < 2) return {error:'not found'};
    const cell = sh.getRange(row, col);
    const v = (Number(cell.getValue()) || 0) + 1;
    cell.setValue(v);
    return {ok:true, n:v};
  });
}

function report_(req){
  const res = bump_(req.id, 7);
  if(res.ok && res.n >= REPORT_LIMIT) invalidate_();
  return res.ok ? {ok:true, hidden: res.n >= REPORT_LIMIT} : res;
}

/* ---------------- GLOBAL content guard (server side — the real gate) ----------------
   Covers: every Unicode numeral system, spelled-out numbers in ~15 languages,
   CJK numerals, obfuscated emails, links, handles, messenger apps in many
   scripts, "my number" phrases, and selling/dating solicitation.           */

var DIGIT_WORDS_ = (function(){
  var w = ('zero one two three four five six seven eight nine oh '+
    'cero uno dos tres cuatro cinco seis siete ocho nueve '+
    'zéro un deux trois quatre cinq six sept huit neuf '+
    'null eins zwei drei vier fünf funf sechs sieben acht neun '+
    'um dois três tres oito nove '+
    'due cinque sette otto '+
    'sıfır sifir bir iki üç uc dört dort beş bes altı alti yedi sekiz dokuz '+
    'ноль нуль один два три четыре пять шесть семь восемь девять '+
    'nol satu dua tiga empat lima enam tujuh delapan sembilan '+
    'صفر واحد اثنين اثنان ثنين ثلاثه ثلاثة اربعه اربعة أربعه أربعة خمسه خمسة سته ستة سبعه سبعة ثمانيه ثمانية تسعه تسعة '+
    'یک سه چهار پنج شش هفت هشت نه '+
    'ایک تین چار پانچ چھ سات آٹھ نو '+
    'शून्य एक दो तीन चार पांच पाँच छह सात आठ नौ '+
    '공 영 일 이 삼 사 오 육 칠 팔 구').split(/\s+/);
  var s = {};
  for(var i=0;i<w.length;i++) s[w[i]] = true;
  return s;
})();

var CONTACT_APPS_ = /(whats\s*app|واتس\s*اب|واتساب|واتس|وتساب|telegram|تلي?جرام|تلقرام|تليقرام|ватсап|вотсап|вацап|телеграм|snap\s*chat|سناب|снап|snap|insta(gram)?|انستا|انستقرام|انسقرام|инста(грам)?|tik\s*tok|تيك\s*توك|тикток|kik\b|signal|سيجنال|discord|ديسكورد|дискорд|imo\b|ايمو|viber|فايبر|вайбер|wechat|weixin|微信|위챗|line\b|ライン|라인|kakao|카카오|카톡|face\s*book|فيس\s*بوك|фейсбук|messenger|ماسنجر|мессенджер|qq\b)/i;

var CONTACT_INTENT_ = /(add\s*me|follow\s*me|dm\s*me|dm\b|inbox|message\s*me|msg\s*me|text\s*me|call\s*me|contact\s*me|hmu\b|agrega|agr[ée]game|a[ñn][áa]deme|escr[íi]beme|ll[áa]mame|ajoute|[ée]cris\s*moi|appelle\s*moi|adiciona|me\s*chama|manda\s*(msg|mensagem)|ekle\b|bana\s*yaz|beni\s*ara|добавь|напиши\s*мне|пиши\s*мне|звони|加我|私聊|联系我|連絡して|追加して|추가해|연락해|رقمي|رقمى|ضيفو?ني|أضيفو?ني|اضيفو?ني|تواصل\s*معي|كلمو?ني|راسلو?ني|تابعو?ني|عندي\s*(واتس|سناب|انستا))/i;

var MY_NUMBER_ = /(my\s*(number|phone|cell|digits)|num[ée]ro|n[úu]mero|numara|nomor|телефон|номер|мой\s*номер|电话|手机号|微信号|電話番号|번호|رقمي|رقم\s*(جوالي|هاتفي|تلفوني|الواتس))/i;

var SOLICIT_ = /(للبيع|متوفر\s*(توصيل|طلب|كمية)|توصيل\s*لجميع|اسعار\s*خاصه|سعر\s*خاص|بضاعه|بضاعة\s*(اصليه|أصلية|متوفره)|dm\s*to\s*(buy|order)|for\s*sale|selling\s|se\s*vende|vendo\b|à\s*vendre|satılık|продаю|出售|hit\s*me\s*up\s*(for|to)|تعارف|ابغى\s*(بنت|شب|ولد)|ابي\s*(بنت|شب|ولد)|ودي\s*اتعرف|بنات\s*(واتس|سناب|انستا)|شباب\s*(واتس|سناب)|hook\s*up|sugar\s*(daddy|baby)|onlyfans|اونلي\s*فانز|busco\s*(chica|novia|novio)|cherche\s*(fille|femme|meuf)|познакомлюсь|出会い)/i;

var CJK_NUM_RUN_ = /[〇零一二三四五六七八九壱弐参]{6,}/;

function findPII_(text){
  // 1) digits in ANY numeral system
  var digits = 0;
  try{ digits = (text.match(/\p{Nd}/gu) || []).length; }
  catch(e){ digits = (text.match(/[0-9\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\u0E50-\u0E59\uFF10-\uFF19]/g) || []).length; }
  if(digits >= 7) return 'phone';

  // 2) spelled-out numbers: 5+ digit-words in a row (any covered language)
  var tokens = text.toLowerCase().split(/[^\p{L}]+/u).filter(function(t){return t;});
  var run = 0;
  for(var i=0;i<tokens.length;i++){
    run = DIGIT_WORDS_[tokens[i]] ? run + 1 : 0;
    if(run >= 5) return 'phone';
  }

  // 3) CJK numeral runs
  if(CJK_NUM_RUN_.test(text)) return 'phone';

  // 4) emails / links / handles
  if(/[\w.+-]+\s*(@|＠|\(at\)|\[at\])\s*[\w-]+\s*(\.|\(dot\)|\[dot\])\s*\w+/i.test(text)) return 'email';
  if(/(https?:\/\/|www\.|\.com\b|\.net\b|\.io\b|\.me\b)/i.test(text)) return 'link';
  if(/(^|\s)@[a-z0-9_.]{3,}/i.test(text)) return 'handle';

  // 5) messenger apps + intent (or any digits at all)
  if(CONTACT_APPS_.test(text) && (CONTACT_INTENT_.test(text) || digits >= 3)) return 'contact';
  if(MY_NUMBER_.test(text)) return 'contact';

  // 6) selling / promo / meetups
  if(SOLICIT_.test(text)) return 'solicit';

  return null;
}

/* ---------------- translation (FREE via Google Translate built-in) ----------------
   Uses LanguageApp.translate — free, no API key needed.
   If ANTHROPIC_API_KEY is ever added to Script Properties, Claude is used
   instead for more nuanced, emotional translations. Both are cached 6h.  */

const LANG_CODES = {
  'English':'en','Spanish':'es','Arabic':'ar','French':'fr','German':'de',
  'Portuguese':'pt','Turkish':'tr','Hindi':'hi','Indonesian':'id',
  'Chinese':'zh','Japanese':'ja','Korean':'ko','Russian':'ru'
};

function translate_(req){
  const text = String(req.text || '').slice(0, 600);
  const lang = String(req.lang || 'English').slice(0, 24);
  if(!text) return {error:'empty'};

  const cache = CacheService.getScriptCache();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text + '|' + lang);
  const key = 'tr' + Utilities.base64EncodeWebSafe(digest).slice(0, 24);
  const hit = cache.get(key);
  if(hit) return {ok:true, translation:hit, cached:true};

  const apiKey = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  let out = '';

  if(apiKey){
    out = translateWithClaude_(text, lang, apiKey);
  }
  if(!out){
    const code = LANG_CODES[lang] || 'en';
    out = LanguageApp.translate(text, '', code);   // '' = auto-detect source
  }
  if(!out) return {error:'translation failed'};

  cache.put(key, out, 21600);
  return {ok:true, translation: out};
}

function translateWithClaude_(text, lang, apiKey){
  try{
    const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method: 'post',
      contentType: 'application/json',
      headers: {'x-api-key': apiKey, 'anthropic-version': '2023-06-01'},
      payload: JSON.stringify({
        model: MODEL_,
        max_tokens: 800,
        messages: [{role:'user', content:
          'Translate the following anonymous message into ' + lang +
          '. Preserve its tone and emotion. Return ONLY the translation, nothing else.\n\n' + text}]
      }),
      muteHttpExceptions: true
    });
    const data = JSON.parse(res.getContentText());
    if(data.error) return '';
    return (data.content || []).map(function(b){ return b.text || ''; }).join('\n').trim();
  }catch(err){
    return '';
  }
}
