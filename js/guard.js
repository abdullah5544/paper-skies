/* ============================================================
   Paper Skies — content guard (client mirror of the server gate)
   Blocks contact info, selling and meetups in any language.
   Detects crisis language so we can offer support — never to block.
   ============================================================ */

const DIGIT_WORDS = new Set((
  'zero one two three four five six seven eight nine oh ' +
  'cero uno dos tres cuatro cinco seis siete ocho nueve ' +
  'zéro un deux trois quatre cinq six sept huit neuf ' +
  'null eins zwei drei vier fünf funf sechs sieben acht neun ' +
  'um dois três tres oito nove ' +
  'due cinque sette otto ' +
  'sıfır sifir bir iki üç uc dört dort beş bes altı alti yedi sekiz dokuz ' +
  'ноль нуль один два три четыре пять шесть семь восемь девять ' +
  'nol satu dua tiga empat lima enam tujuh delapan sembilan ' +
  'صفر واحد اثنين اثنان ثنين ثلاثه ثلاثة اربعه اربعة أربعه أربعة خمسه خمسة سته ستة سبعه سبعة ثمانيه ثمانية تسعه تسعة ' +
  'یک سه چهار پنج شش هفت هشت نه ' +
  'ایک تین چار پانچ چھ سات آٹھ نو ' +
  'शून्य एक दो तीन चार पांच पाँच छह सात आठ नौ ' +
  '공 영 일 이 삼 사 오 육 칠 팔 구'
).split(/\s+/));

const CONTACT_APPS = /(whats\s*app|واتس\s*اب|واتساب|واتس|وتساب|telegram|تلي?جرام|تلقرام|تليقرام|ватсап|вотсап|вацап|телеграм|snap\s*chat|سناب|снап|snap|insta(gram)?|انستا|انستقرام|انسقرام|инста(грам)?|tik\s*tok|تيك\s*توك|тикток|kik\b|signal|سيجنال|discord|ديسكورد|дискорд|imo\b|ايمو|viber|فايبر|вайбер|wechat|weixin|微信|위챗|line\b|ライン|라인|kakao|카카오|카톡|face\s*book|فيس\s*بوك|фейсбук|messenger|ماسنجر|мессенджер|qq\b)/i;

const CONTACT_INTENT = /(add\s*me|follow\s*me|dm\s*me|dm\b|inbox|message\s*me|msg\s*me|text\s*me|call\s*me|contact\s*me|hmu\b|agrega|agr[ée]game|a[ñn][áa]deme|escr[íi]beme|ll[áa]mame|ajoute|[ée]cris\s*moi|appelle\s*moi|adiciona|me\s*chama|manda\s*(msg|mensagem)|ekle\b|bana\s*yaz|beni\s*ara|добавь|напиши\s*мне|пиши\s*мне|звони|加我|私聊|联系我|連絡して|追加して|추가해|연락해|رقمي|رقمى|ضيفو?ني|أضيفو?ني|اضيفو?ني|تواصل\s*معي|كلمو?ني|راسلو?ني|تابعو?ني|عندي\s*(واتس|سناب|انستا))/i;

const MY_NUMBER = /(my\s*(number|phone|cell|digits)|num[ée]ro|n[úu]mero|numara|nomor|телефон|номер|мой\s*номер|电话|手机号|微信号|電話番号|번호|رقمي|رقم\s*(جوالي|هاتفي|تلفوني|الواتس))/i;

const SOLICIT = /(للبيع|متوفر\s*(توصيل|طلب|كمية)|توصيل\s*لجميع|اسعار\s*خاصه|سعر\s*خاص|بضاعه|بضاعة\s*(اصليه|أصلية|متوفره)|dm\s*to\s*(buy|order)|for\s*sale|selling\s|se\s*vende|vendo\b|à\s*vendre|satılık|продаю|出售|hit\s*me\s*up\s*(for|to)|تعارف|ابغى\s*(بنت|شب|ولد)|ابي\s*(بنت|شب|ولد)|ودي\s*اتعرف|بنات\s*(واتس|سناب|انستا)|شباب\s*(واتس|سناب)|hook\s*up|sugar\s*(daddy|baby)|onlyfans|اونلي\s*فانز|busco\s*(chica|novia|novio)|cherche\s*(fille|femme|meuf)|познакомлюсь|出会い)/i;

const CJK_NUM_RUN = /[〇零一二三四五六七八九壱弐参]{6,}/;

function countDigits(text) {
  try { return (text.match(/\p{Nd}/gu) || []).length; }
  catch (e) {
    return (text.match(/[0-9٠-٩۰-۹०-९০-৯๐-๙０-９]/g) || []).length;
  }
}

/** Returns a human message if the note must not be posted, else null. */
export function guardCheck(text) {
  const digits = countDigits(text);
  if (digits >= 7)
    return "Too many digits — that could be a phone number, however it's written. Take the numbers out.";

  const tokens = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  let run = 0;
  for (const tk of tokens) {
    run = DIGIT_WORDS.has(tk) ? run + 1 : 0;
    if (run >= 5) return "Spelling out a number doesn't work either 😉 This is a place to let go — not to connect.";
  }
  if (CJK_NUM_RUN.test(text)) return 'That looks like a number. Keep it anonymous.';

  if (/[\w.+-]+\s*(@|＠|\(at\)|\[at\])\s*[\w-]+\s*(\.|\(dot\)|\[dot\])\s*\w+/i.test(text))
    return 'That looks like an email address. This is a place to let go — not to connect.';
  if (/(https?:\/\/|www\.|\.com\b|\.net\b|\.io\b|\.me\b)/i.test(text))
    return 'No links. Just your words.';
  if (/(^|\s)@[a-z0-9_.]{3,}/i.test(text))
    return 'No usernames or handles. Keep it anonymous.';

  if (CONTACT_APPS.test(text) && (CONTACT_INTENT.test(text) || digits >= 3))
    return 'No exchanging contacts here. This sky is for letting go — not linking up.';
  if (MY_NUMBER.test(text)) return 'No phone numbers. Keep it anonymous.';
  if (SOLICIT.test(text)) return 'This sky is for feelings only — no selling, no promoting, no meetups.';
  return null;
}

/* Crisis language — used ONLY to show support, never to block or shame. */
const CRISIS = /(suicid|kill\s*my\s*self|killing\s*my\s*self|end\s*(it\s*all|my\s*life)|want\s*to\s*die|wanna\s*die|don'?t\s*want\s*to\s*(live|be\s*alive|wake\s*up)|no\s*reason\s*to\s*live|better\s*off\s*(dead|without\s*me)|self[\s-]*harm|cut(ting)?\s*my\s*self|hurt(ing)?\s*my\s*self|انتحار|انتحر|اقتل\s*نفسي|ابي\s*اموت|ابغى\s*اموت|أبي\s*أموت|اريد\s*ان\s*اموت|أريد\s*أن\s*أموت|ودي\s*اموت|انهي\s*حياتي|أنهي\s*حياتي|اذي\s*نفسي|أؤذي\s*نفسي|suicidio|suicidarme|me\s*quiero\s*morir|quiero\s*morir|quitarme\s*la\s*vida|je\s*veux\s*mourir|me\s*tuer|me\s*suicider|ich\s*will\s*sterben|mich\s*umbringen|quero\s*morrer|me\s*matar|intihar|ölmek\s*istiyorum|самоубийств|покончить\s*с\s*собой|хочу\s*умереть|自杀|想死|自殺|死にたい|자살|죽고\s*싶|bunuh\s*diri|ingin\s*mati|आत्महत्या|मरना\s*चाहता|मरना\s*चाहती)/i;

export function crisisCheck(text) { return CRISIS.test(text); }

export const HELPLINE_URL = 'https://findahelpline.com';
