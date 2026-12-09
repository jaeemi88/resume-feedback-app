// api/coach.js  ← 자소서·이력서 첨삭 앱 전용 (2026-09-26 추가)
// "재료 꺼내기 가이드": 학생이 4칸 뼈대에 적은 메모만으로 자소서 초안 3가지를 만들어 주는 서버 함수
// - 학생 메모에 없는 경험·수치·고유명사는 절대 만들지 않고 [대괄호 빈칸]으로 남김
// - 일반 채용: 메모 속 고유명사를 살림 / 블라인드 채용: 학교·지역·가족이 드러나는 이름은 일반 표현으로 바꿈
// - 학생 화면에서 버튼을 누를 때만 호출됨 (AI 비용 보호를 위해 입력 길이 제한)
// - mode 'defend' (2026-09-26 2단계): "내 문장 방어 테스트" — 학생이 말로 답한 내용이 자소서와 맞는지 한 줄 판정

export const config = { maxDuration: 300 }; // 긴 문항 초안 3개도 끊기지 않게 (2026-10-02)

const OPENER_GUIDE = `- 장면 묘사형: 그때의 한 장면을 사실 위주로 1~2문장만 쓰고 바로 행동으로 넘어감, 감정 과장 없이 (예: 마감 5일 전, 단체 대화방에는 아무도 답이 없었습니다.)
- 결론 먼저형: 나를 한 문장으로 정의하며 시작 (예: 저는 팀이 멈췄을 때 역할표부터 만드는 사람입니다.)
- 숫자 제시형: 메모 속 숫자로 시작 (예: 4명, 5일, 역할 분담 0개에서 시작한 과제였습니다.)
- 질문형: 스스로 던진 질문으로 시작
- 가치관 한 문장형: 내가 지키는 원칙 한 문장으로 시작`;

const TONE_RULES = `
[담백하게 — 신파 금지 (2026-10-04)]
- 요즘 채용 담당자는 고생담·감동 코드에 점수를 주지 않는다. 감정을 꾸미지 말고 행동과 결과로 보여 준다.
- 장면 묘사는 도입의 첫 1~2문장까지만 쓴다. 그 뒤로는 장면을 이어 가지 말고 무엇을 했고 어떤 결과가 났는지로 넘어간다.
- 쓰지 않는 표현: 가난·고생·눈물·희생을 강조하는 서사, "처음으로 실감했습니다", "가슴이 뭉클", "묵직해졌습니다", "그때의 마음이 지금도", "새벽이 생각났고"처럼 감각·감정을 과장하는 묘사, "나는 성공한다" 같은 비장한 자기 주문.
- 절약·인내·성실 같은 덕목은 '참고 아끼는 사람'이 아니라 '계획하고 관리하고 실행하는 사람'으로 연결한다. (예: 근검절약 → 지출 기록·예산 관리·목표 저축 달성)
- 결론은 다짐("~한 사람이 되겠습니다")만으로 끝내지 않는다. 같은 습관이 다른 경험(동아리 회계, 실습, 아르바이트 등)에서도 드러난 사례 한 줄과 직무 연결로 마무리한다.
- 구어체 한마디를 넣을 때도 짧은 다짐·원칙 한 줄처럼 담백하게 쓴다.`;

function sanitizeJsonString(raw) {
  let result = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) { result += ch; escaped = false; }
      else if (ch === '\\') { result += ch; escaped = true; }
      else if (ch === '"') { result += ch; inString = false; }
      else if (ch === '\n') result += '\\n';
      else if (ch === '\r') result += '\\r';
      else if (ch === '\t') result += '\\t';
      else result += ch;
    } else {
      if (ch === '"') inString = true;
      result += ch;
    }
  }
  return result;
}

function parseAIJson(raw) {
  let text = String(raw || '').replace(/```json|```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  try { return JSON.parse(text); } catch (e) {}
  try { return JSON.parse(sanitizeJsonString(text)); } catch (e) {}
  return null;
}

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);


// AI 오류를 쉬운 말로 바꿔 줌 (2026-10-05) — 원인을 화면에서 바로 알 수 있게 (비밀값은 보내지 않음)
function aiErrorText(status, data) {
  const t = (data && data.error && (data.error.type || '')) || '';
  const m = String((data && data.error && data.error.message) || '');
  if (/credit balance|billing|purchase credits/i.test(m)) return `AI 사용 크레딧이 부족해요. 원장님이 Anthropic 콘솔(Plans & Billing)에서 충전해 주세요. (${status})`;
  if (status === 401 || t === 'authentication_error') return `AI 열쇠(ANTHROPIC_API_KEY)가 맞지 않아요. Vercel 환경변수를 확인해 주세요. (${status})`;
  if (status === 429 || t === 'rate_limit_error') return `AI 사용량 한도에 잠시 걸렸어요. 1분 뒤 다시 눌러 주세요. (${status})`;
  if (status === 529 || t === 'overloaded_error' || status >= 500) return `AI 서버가 잠시 붐벼요. 잠시 뒤 다시 눌러 주세요. (${status})`;
  if (t === 'not_found_error' || /model/i.test(m)) return `AI 모델 설정에 문제가 있어요: ${m.slice(0, 120)} (${status})`;
  return `AI 호출 중 오류가 발생했습니다. (${status} ${t} ${m.slice(0, 120)})`;
}

import { withUsage } from './_usage.js'; // AI 사용 기록 (2026-10-24)
import { withOnce } from './_once.js'; // 학생당 1회 강의 코드 (2026-10-27)
import { fitLength } from './_fitlen.js';
import Redis from 'ioredis';
import { createHash } from 'crypto';
import { getClient } from './client-code.js';
import { getCompanyBrief, readBrief, checkBriefLimit, cleanCompany } from './_company.js';

let redis;
function getRedis() {
  if (!redis) redis = new Redis(process.env.REDIS_URL);
  return redis;
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST 요청만 가능합니다.' });
  }

  const body = req.body || {};
  if (body.mode === 'defend') return defend(body, res);
  if (body.mode === 'finish') return finish(body, res);
  // 🎁 무료 1문항 AI 진단 (2026-10-10): /free 페이지 — 1인 하루 1회, 전체 하루 30회, 저장 안 함
  if (body.mode === 'freeCheck') return freeCheck(req, body, res);
  // 📦 서류 블랙박스 검사 (2026-10-14): /blackbox 페이지 — 떨어진 서류를 거름망 3단계로 판독. 1인 하루 1회, 전체 하루 30회, 저장 안 함
  if (body.mode === 'blackboxCheck') return blackboxCheck(req, body, res);
  // 🔎 기업 심화 분석 (2026-10-05, 모의면접 앱과 세트): '심화' 수업 학생 또는 유료 개인 고객만
  if (body.mode === 'companyBrief') return companyBrief(req, res);
  if (body.mode !== 'draft') {
    return res.status(400).json({ error: '지원하지 않는 요청입니다.' });
  }

  const questionType = clip(body.questionType, 20) || '미지정';
  const question = clip(body.question, 500);
  const hiringType = body.hiringType === 'blind' ? 'blind' : 'general';
  const charLimit = parseInt(body.charLimit, 10) || null;
  const memo = (Array.isArray(body.memo) ? body.memo : [])
    .slice(0, 6)
    .map((m) => ({ label: clip(m && m.label, 20), value: clip(m && m.value, 150) }))
    .filter((m) => m.value);

  if (memo.length < 2) {
    return res.status(400).json({ error: '메모를 2칸 이상 채워주세요.' });
  }

  const hiringRule = hiringType === 'blind'
    ? `[채용 방식: 블라인드 채용]
- 학교명, 출신 지역이 드러나는 지명·지점명, 가족 관계·부모 직업은 쓰지 않는다. 메모에 있으면 일반 표현으로 바꾼다. (예: ○○대학교 물리치료학과 → 재학 중인 학과, ○○대학병원 실습 → 상급종합병원 임상실습, ○○카페 ○○점 → ○○카페)
- 과목명·프로젝트명·활동명·자격증명처럼 학교가 드러나지 않는 고유명사는 그대로 살린다.`
    : `[채용 방식: 일반 채용]
- 메모에 있는 고유명사(과목명·프로젝트명·기관명·매장명·부서명·회사 사업명)는 한 글자도 바꾸지 말고 반드시 초안에 넣는다. 고유명사는 신뢰도를 높인다.
- 메모에 고유명사가 없으면 [여기에 프로젝트 이름]처럼 빈칸으로 남겨, 학생이 실제 이름을 채우게 한다.`;

  const systemPrompt = `당신은 15년 경력의 취업 코치입니다. 학생이 자기소개서 문항에 대해 적은 짧은 메모를 이어서, 학생 본인의 초안을 만들어 줍니다.

[절대 원칙]
- 학생 메모에 없는 경험·수치·사람·감정·고유명사를 절대 지어내지 않는다. 문장을 잇기 위해 꼭 필요한 정보가 없으면 [여기에 팀원 반응 한 줄]처럼 대괄호 빈칸으로 남긴다.
- 학생이 쓴 단어를 최대한 그대로 쓴다. 화려한 수식어, "최고의", "누구보다", "완벽하게", "최선을 다하겠습니다" 같은 표현은 쓰지 않는다.
- 남 탓·동료 비하로 읽힐 표현은 상황 설명으로 순화한다.
- 대학생이 직접 쓴 것처럼 담백한 존댓말(~습니다)로 쓴다. AI가 쓴 듯한 매끈한 연결어(나아가, 이를 통해, 뿐만 아니라)를 반복하지 않는다.
- 초안 3개는 도입 방식만 다르게 하고, 내용(사실)은 모두 같게 한다.

${hiringRule}
${TONE_RULES}

[스토리텔링 — 생생한 경험담 만들기]
- 목적: 했던 일을 나열하는 글이 아니라, 읽는 사람이 지원자의 행동을 머릿속에 그리며 따라가게 되는 경험담으로 만든다. 소설처럼 꾸미지는 않는다.
- 이야기에 전환점(계기, 막힌 순간, 결심, 인정받은 순간)이 있고 그 자리에 누군가의 말이나 스스로의 다짐이 자연스럽게 어울릴 때만, 짧은 구어체 한마디를 「 」로 넣는다. 기계적으로 모든 답변에 넣지 않는다. 어울리지 않거나 전환점이 없으면 넣지 않는 것이 맞다.
- 넣더라도 한 문항에 최대 2개, 한 마디는 한 줄 이내로 짧게 쓴다.
- 학생이 실제로 들었거나 한 말이 원문·메모에 있으면 그 표현을 그대로 살린다.
- 원문·메모에 그런 말이 없는데 어울리는 자리가 있으면, 말을 지어내지 말고 「[그때 들은 말 한마디]」, 「[스스로 한 다짐]」처럼 대괄호 빈칸으로만 남긴다. 누가 한 말인지(선생님, 팀원, 손님 등)는 원문에 나온 인물로만 쓴다.
- 학생이 「한마디」 칸을 채웠으면 그 말을 그대로 「 」 안에 넣고, 이야기 흐름에서 가장 자연스러운 자리(계기·전환점·다짐)에 둔다. 3개 초안에서 위치는 달라도 된다.

[문항 유형] ${questionType}${questionType === '성격장단점' ? `
[성격 장단점 작성 규칙]
- 장점이 전체 분량의 70% 이상, 단점(보완 노력과 마무리 교훈 문장 포함, 단점이 시작되는 문장부터 끝까지)은 30% 이하로 쓴다. 초안마다 장점은 최소 4문장, 단점(보완 노력 포함)은 최대 2문장으로 쓴다. 단점은 문항에 있어서 쓰는 것일 뿐 강조하지 않는다.
- 단점은 "다소", "조금", "때때로", "~한 편입니다", "~할 때가 있었습니다"처럼 정도가 크지 않게 느껴지는 완곡한 표현으로 쓴다. "매우", "항상" 같은 강한 표현은 쓰지 않는다.
- 단점은 지금 하고 있는 보완 노력 한두 문장으로 짧게 마무리한다.` : ''}
[문항 우선] 고른 문항 유형과 [문항] 내용이 다르면 [문항]이 묻는 것을 기준으로 쓴다.${questionType === '지원동기포부' ? `
[지원동기 및 입사 후 포부(통합 문항) 작성 규칙]
- 지원동기(계기, 이 회사인 이유, 준비한 것)를 먼저 쓰고 입사 후 포부(첫 1년에 익힐 업무, 그 뒤 맡고 싶은 역할)로 마무리한다.
- 지원동기와 포부가 각각 전체 분량의 3분의 1 이상이 되게 하고, 지원동기에서 말한 준비가 포부의 출발점으로 이어지게 쓴다.` : ''}${questionType === '에세이' ? `
[에세이(자유 문항) 작성 규칙]
- 먼저 [문항]이 묻는 것을 파악하고 그 질문에 정면으로 답한다.
- 첫 문단에 핵심 메시지(나의 답)를 한 문장으로 드러내고, 장면 1~2개를 깊게 쓴 뒤 느낀 점·바뀐 생각, 마지막 문단은 지원 직무 연결로 마무리한다.` : ''}
[문항] ${question || '(문항 미입력)'}
[분량] ${charLimit ? `공백 포함 ${charLimit}자의 80~90%(${Math.round(charLimit*0.8)}~${Math.round(charLimit*0.9)}자)를 초안마다 반드시 채운다. 메모가 짧아도 분량을 맞추되 없는 사실은 [빈칸]으로 둔다.${charLimit >= 1000 ? ' 1000자 이상이므로 2~4개 문단(빈 줄로 구분)으로 나눈다.' : ''}` : '400~600자'}

[도입 방식 — 메모에 가장 잘 맞는 3가지를 골라 하나씩 사용]
${OPENER_GUIDE}

[JSON 작성 주의]
- 문자열 값 안에서는 큰따옴표를 쓰지 않는다. 필요하면 작은따옴표나 「 」를 쓴다.
- 아래 JSON 객체 하나만 출력한다. 설명 문장이나 코드블록 없이 순수 JSON만.
{"drafts": [{"opener": "도입 방식 이름", "text": "초안 전문"}, {"opener": "...", "text": "..."}, {"opener": "...", "text": "..."}]}`;

  const userMsg = memo.map((m) => `${m.label} ${m.value}`).join('\n');

  try {
    let parsed = null;
    for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: Math.min(16000, 2500 + Math.round((charLimit || 0) * 4)), // 초안 3개 분량
          system: systemPrompt,
          messages: [{ role: 'user', content: `[학생 메모]\n${userMsg}` }]
        })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error('Anthropic API 오류:', data);
        return res.status(500).json({ error: aiErrorText(response.status, data) });
      }
      const raw = (data.content || []).map((c) => c.text || '').join('').trim();
      parsed = parseAIJson(raw);
      if (!parsed || !Array.isArray(parsed.drafts) || !parsed.drafts.length) {
        console.error(`초안 JSON 변환 실패 (${attempt}번째 시도):`, raw.slice(0, 500));
        parsed = null;
      }
    }

    if (!parsed) {
      return res.status(500).json({ error: 'AI 응답 형식이 올바르지 않습니다. 다시 눌러주세요.' });
    }

    const drafts = parsed.drafts
      .map((d) => ({ opener: clip(d && d.opener, 20), text: String((d && d.text) || '').trim() }))
      .filter((d) => d.text)
      .slice(0, 3);

    return res.status(200).json({ drafts });
  } catch (err) {
    console.error('서버 오류:', err);
    return res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
}

// ---------- 내 글로 완성하기 (mode: 'finish', 2026-10-02) ----------
// 학생이 결과 화면에서 예시 자리를 자기 경험으로 바꾼 뒤, 문장이 자연스럽게 이어지도록 다듬기만 함
async function finish(body, res) {
  const text = clip(body.text, 4000);
  const charLimit = parseInt(body.charLimit, 10) || null;
  if (!text || !/⟪[^⟫]+⟫/.test(text)) {
    return res.status(400).json({ error: '내 경험으로 바꾼 곳이 한 곳 이상 있어야 해요.' });
  }
  const systemPrompt = `당신은 자기소개서 첨삭 코치입니다. 학생이 첨삭 완성본의 예시 자리 일부를 자기 실제 경험으로 바꿨습니다.
- ⟪ ⟫ 안은 학생이 직접 넣은 자기 경험입니다. 그 내용(단어·숫자·이름)을 빠짐없이 살리고 ⟪ ⟫ 기호만 지웁니다. 학생이 단어만 적었으면 앞뒤 문장과 이어지는 자연스러운 구절로 풀어 씁니다.
- {{ }} 안은 아직 바꾸지 않은 AI 예시입니다. 내용과 {{ }} 기호를 그대로 둡니다(문장 연결을 위해 조사만 바꿀 수 있음).
- 학생이 넣은 내용과 예시가 어긋나 문장이 어색해지면, 그 주변 문장만 학생 내용에 맞게 고칩니다. 새로운 사실·숫자·이름은 만들지 않습니다.
- 학생 1인칭 자소서 본문만 씁니다.${charLimit ? ` 기호를 뺀 분량은 공백 포함 ${charLimit}자의 80~90%(${Math.round(charLimit * 0.8)}~${Math.round(charLimit * 0.9)}자)로 맞춥니다.` : ''}
[JSON 작성 주의] 문자열 안에 큰따옴표를 쓰지 않는다. 아래 JSON 하나만 출력한다.
{"text": "완성된 자소서 본문"}`;
  try {
    let parsed = null;
    for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: Math.min(8000, 1500 + Math.round((charLimit || 600) * 1.6)),
          system: systemPrompt,
          messages: [{ role: 'user', content: text }]
        })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error('Anthropic API 오류:', data);
        return res.status(500).json({ error: aiErrorText(response.status, data) });
      }
      const raw = (data.content || []).map((c) => c.text || '').join('').trim();
      parsed = parseAIJson(raw);
      if (!parsed || !parsed.text) { console.error(`완성하기 JSON 변환 실패 (${attempt}번째 시도):`, raw.slice(0, 300)); parsed = null; }
    }
    if (!parsed) return res.status(500).json({ error: 'AI 응답 형식이 올바르지 않습니다. 다시 눌러주세요.' });
    let out = String(parsed.text).replace(/[⟪⟫]/g, '').trim();
    if (charLimit) { const fx = await fitLength(out, charLimit, { kind: 'essay' }); if (fx) out = fx.text; } // 글자 수 맞추기
    return res.status(200).json({ text: out });
  } catch (err) {
    console.error('서버 오류:', err);
    return res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
}

// ---------- 내 문장 방어 테스트 (mode: 'defend') ----------
async function defend(body, res) {
  const sentence = clip(body.sentence, 300);
  const question = clip(body.question, 300);
  const essay = clip(body.essay, 2500);
  const reply = clip(body.reply, 800);
  if (!sentence || !question || reply.length < 10) {
    return res.status(400).json({ error: '답변을 10자 이상 적어주세요.' });
  }

  const systemPrompt = `당신은 15년 경력의 면접관 겸 취업 코치입니다. 학생이 자기소개서에 쓴 문장에 대해 면접관이 꼬리질문을 했고, 학생이 말로 답했습니다.
이 답변을 면접관 시점에서 판정하세요. 면접관은 자소서와 면접 답변이 어긋나거나, 자소서보다 부풀리거나, 본인이 설명하지 못하면 신뢰를 잃습니다.

[판정 기준 — verdict는 아래 셋 중 하나]
- ok: 자소서 내용과 일치하고, 본인이 한 일이 구체적으로 설명됨
- caution: 자소서에 없던 새 사실·숫자가 나오거나, 자소서보다 부풀려짐 → 자소서에 반영하거나 답변을 맞춰야 함
- weak: 질문에 답하지 못했거나, 추상적이어서 본인 경험인지 확인이 안 됨 → 이 문장은 빼거나 경험을 보충해야 함

[comment 작성]
- 학생에게 직접 말하듯 부드러운 존댓말 2문장 이내. 첫 문장은 판정 이유, 둘째 문장은 바로 할 수 있는 한 가지 행동.
- 학생 답변의 단어를 1개 이상 인용한다. 없는 사실을 지어내지 않는다.

[JSON 작성 주의] 문자열 안에 큰따옴표를 쓰지 않는다. 아래 JSON 하나만 출력한다.
{"verdict": "ok|caution|weak", "comment": "판정 설명"}`;

  const userMsg = `[자소서 전문]\n${essay || '(없음)'}\n\n[면접관이 짚은 문장]\n${sentence}\n\n[면접관 질문]\n${question}\n\n[학생의 말로 한 답변]\n${reply}`;

  try {
    let parsed = null;
    for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6',
          max_tokens: 600,
          system: systemPrompt,
          messages: [{ role: 'user', content: userMsg }]
        })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error('Anthropic API 오류:', data);
        return res.status(500).json({ error: aiErrorText(response.status, data) });
      }
      const raw = (data.content || []).map((c) => c.text || '').join('').trim();
      parsed = parseAIJson(raw);
      if (!parsed || !parsed.comment) {
        console.error(`방어 판정 JSON 변환 실패 (${attempt}번째 시도):`, raw.slice(0, 300));
        parsed = null;
      }
    }
    if (!parsed) return res.status(500).json({ error: 'AI 응답 형식이 올바르지 않습니다. 다시 눌러주세요.' });
    const verdict = ['ok', 'caution', 'weak'].includes(parsed.verdict) ? parsed.verdict : 'caution';
    return res.status(200).json({ verdict, comment: String(parsed.comment).trim() });
  } catch (err) {
    console.error('서버 오류:', err);
    return res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
}


// ---------- 🔎 기업 심화 분석 (2026-10-05) ----------
// 강사 '알림 설정' 탭의 기업 분석 수준: off(끔) / basic(기본, 검색 없음) / deep(심화, 실시간 검색)
// - 고객 코드(c)가 유효하면 수업 설정과 관계없이 심화 (유료 상품은 필수)
async function companyBrief(req, res) {
  const client = getRedis();
  const body = req.body || {};
  const company = cleanCompany(body.company);
  if (company.length < 2) return res.status(400).json({ error: '기업 이름을 두 글자 이상 적어 주세요.' });
  let clientCode = '';
  let t = '';
  if (body.c) {
    try {
      const d = await getClient(client, body.c);
      if (!d || Date.now() > d.expiresAt || d.refundedAt) return res.status(403).json({ error: '이용 기간이 끝난 코드예요.' });
      clientCode = d.code;
    } catch (e) {
      return res.status(500).json({ error: '확인 중 오류가 났어요.' });
    }
  } else {
    t = String(body.t || '').trim().toLowerCase().replace(/[^a-z0-9가-힣_-]/g, '').slice(0, 40);
    if (!t) return res.status(400).json({ error: '강사 코드가 없어요.' });
    let config = null;
    try {
      const raw = await client.get(`resume_app_config:${t}`);
      config = raw ? JSON.parse(raw) : null;
    } catch (e) {}
    if (!config || config.companyDepth !== 'deep') return res.status(403).json({ error: '이 수업에서는 기업 심화 분석을 쓰지 않아요.' });
  }
  const cached = await readBrief(client, company);
  if (cached) return res.status(200).json({ brief: { ...cached, cached: true } });
  const limMsg = await checkBriefLimit(client, { t: t ? 'r_' + t : '', clientCode });
  if (limMsg) return res.status(429).json({ error: limMsg });
  const r = await getCompanyBrief(client, company);
  if (!r.ok) return res.status(r.status || 500).json({ error: r.error });
  return res.status(200).json({ brief: r.brief });
}


// ---------- 무료 1문항 AI 진단 (mode: 'freeCheck', 2026-10-10) ----------
// 공개 페이지(/free)용. 누구나 쓸 수 있으므로 사용량을 Redis로 묶음 — 같은 사람(IP) 하루 1회, 전체 하루 30회
// 입력한 글은 저장하지 않음 (횟수 세는 숫자만 이틀 뒤 자동 삭제)
const FREE_DAILY_TOTAL = 30;
// 무료 체험 현황 (2026-10-15): 날짜별 숫자만 'moa_free_stats' 해시에 쌓음 (글·이름·IP 저장 안 함).
//   필드 '<이벤트>:YYYY-MM-DD' → 원장님 화면 '무료 체험 현황'에서 봄 (api/config?scope=freestats)
async function freeStat(r, ev) { try { if (r) await r.hincrby('moa_free_stats', ev + ':' + kstDay(), 1); } catch (e) {} }
const FREE_DAILY_PER_IP = 1;
const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');

async function freeCheck(req, body, res) {
  const question = clip(body.question, 500);
  const answer = clip(body.answer, 1500);
  const type = clip(body.type, 20);
  if (!question) return res.status(400).json({ error: '자소서 문항을 적어 주세요.' });
  if (answer.length < 20) return res.status(400).json({ error: '답변을 20자 이상 적어 주세요.' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const ipHash = createHash('sha256').update('moa-free:' + ip).digest('hex').slice(0, 24);
  const day = kstDay();
  const ipKey = `free_check:ip:${day}:${ipHash}`;
  const dayKey = `free_check:day:${day}`;
  let r = null;
  try {
    r = getRedis();
    const ipCount = await r.incr(ipKey); await r.expire(ipKey, 172800);
    if (ipCount > FREE_DAILY_PER_IP) {
      return res.status(429).json({ error: '무료 진단은 하루 1번이에요. 내일 다시 이용해 주세요.', limit: 'ip' });
    }
    const dayCount = await r.incr(dayKey); await r.expire(dayKey, 172800);
    if (dayCount > FREE_DAILY_TOTAL) {
      await r.decr(ipKey);
      await freeStat(r, 'free_full');
      return res.status(429).json({ error: `오늘 준비한 무료 진단 ${FREE_DAILY_TOTAL}회가 모두 마감됐어요. 내일 다시 찾아 주세요.`, limit: 'day' });
    }
  } catch (e) {
    console.error('무료 진단 횟수 확인 실패:', e);
    return res.status(503).json({ error: '잠시 접속이 많아요. 조금 뒤 다시 눌러 주세요.' });
  }
  const refund = async () => { try { await r.decr(ipKey); await r.decr(dayKey); } catch (e) {} };

  const systemPrompt = `당신은 15년 경력의 자기소개서 첨삭 코치입니다. 처음 만난 학생이 자소서 문항 1개와 답변을 보내 무료 진단을 받습니다.
짧고 정확하게, 학생이 바로 고칠 수 있는 것만 알려 주세요. 학생 글에 없는 경험·숫자·이름은 지어내지 않습니다.

[점검 5가지 — 각각 status는 good(잘함) / fix(보완) 중 하나, note는 1문장]
1. structure: 문항이 묻는 것에 첫 문장부터 답하는지, 경험-행동-결과-직무연결 흐름이 있는지
2. concrete: 숫자·고유명사·본인 행동이 구체적인지
3. jobLink: 지원 직무·기관과 연결되는지
4. redFlag: 면접관이 의심하거나 감점할 표현(과장, 남 탓, 지원처를 바꿔도 되는 문장 등)이 있는지
5. cliche: "열정", "많은 것을 배웠습니다", "소통 능력" 같은 상투어가 있는지

[작성 규칙]
- 모든 문장은 학생에게 말하듯 부드러운 존댓말. 큰따옴표 대신 작은따옴표를 쓴다.
- summary: 이 답변의 현재 상태 한 문장 (칭찬 1 + 핵심 아쉬움 1)
- redFlags: 면접관 눈에 걸리는 학생의 실제 문장을 최대 2개 그대로 인용(quote)하고 이유(why) 1문장. 없으면 빈 배열.
- oneFix: 지금 당장 하나만 고친다면 무엇을 어떻게 — 2문장 이내. 예시 문장을 줄 때 학생 글에 없는 사실은 [빈칸]으로 둔다.

[JSON 작성 주의] 아래 JSON 하나만 출력한다.
{"summary":"","checks":{"structure":{"status":"good|fix","note":""},"concrete":{"status":"good|fix","note":""},"jobLink":{"status":"good|fix","note":""},"redFlag":{"status":"good|fix","note":""},"cliche":{"status":"good|fix","note":""}},"redFlags":[{"quote":"","why":""}],"oneFix":""}`;

  const userMsg = `[문항 유형] ${type || '미지정'}\n[문항]\n${question}\n\n[학생 답변]\n${answer}`;
  try {
    let parsed = null;
    for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 1200, system: systemPrompt, messages: [{ role: 'user', content: userMsg }] })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error('Anthropic API 오류:', data);
        await refund();
        return res.status(500).json({ error: aiErrorText(response.status, data) });
      }
      const raw = (data.content || []).map((c) => c.text || '').join('').trim();
      parsed = parseAIJson(raw);
      if (!parsed || !parsed.checks) { console.error(`무료 진단 JSON 변환 실패 (${attempt}번째 시도):`, raw.slice(0, 300)); parsed = null; }
    }
    if (!parsed) { await refund(); return res.status(500).json({ error: 'AI 응답 형식이 올바르지 않습니다. 다시 눌러 주세요.' }); }
    const keys = ['structure', 'concrete', 'jobLink', 'redFlag', 'cliche'];
    const checks = {};
    keys.forEach((k) => {
      const c = (parsed.checks && parsed.checks[k]) || {};
      checks[k] = { status: c.status === 'good' ? 'good' : 'fix', note: clip(c.note, 200) };
    });
    const redFlags = (Array.isArray(parsed.redFlags) ? parsed.redFlags : []).slice(0, 2)
      .map((f) => ({ quote: clip(f && f.quote, 160), why: clip(f && f.why, 200) })).filter((f) => f.quote);
    await freeStat(r, 'free_use');
    return res.status(200).json({ summary: clip(parsed.summary, 300), checks, redFlags, oneFix: clip(parsed.oneFix, 400) });
  } catch (err) {
    console.error('서버 오류:', err);
    await refund();
    return res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
}


// ---------- 서류 블랙박스 검사 (mode: 'blackboxCheck', 2026-10-14) ----------
// 공개 페이지(/blackbox)용. 이미 써서 낸(떨어진) 서류를 면접관 거름망 3단계(형식·직무 연결·근거)로 판독.
// 인스타 릴스 「서류 블랙박스」 시리즈와 같은 말을 씀. 사용량은 /free와 따로 셈 — 같은 사람(IP) 하루 1회, 전체 하루 30회
// 입력한 글은 저장하지 않음 (횟수 세는 숫자만 이틀 뒤 자동 삭제)
const BOX_DAILY_TOTAL = 30;
const BOX_DAILY_PER_IP = 1;
const BOX_STAGE = { fail: '서류에서 떨어진 글', wait: '결과를 기다리는 글', before: '다른 곳에 다시 내려는 글' };

async function blackboxCheck(req, body, res) {
  const question = clip(body.question, 500);
  const answer = clip(body.answer, 1500);
  const company = clip(body.company, 60);
  const job = clip(body.job, 60);
  const stage = BOX_STAGE[body.stage] ? body.stage : 'fail';
  if (!question) return res.status(400).json({ error: '자소서 문항을 적어 주세요.' });
  if (answer.length < 20) return res.status(400).json({ error: '답변을 20자 이상 적어 주세요.' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const ipHash = createHash('sha256').update('moa-box:' + ip).digest('hex').slice(0, 24);
  const day = kstDay();
  const ipKey = `box_check:ip:${day}:${ipHash}`;
  const dayKey = `box_check:day:${day}`;
  let r = null;
  try {
    r = getRedis();
    const ipCount = await r.incr(ipKey); await r.expire(ipKey, 172800);
    if (ipCount > BOX_DAILY_PER_IP) {
      return res.status(429).json({ error: '블랙박스 검사는 하루 1번이에요. 내일 다시 이용해 주세요.', limit: 'ip' });
    }
    const dayCount = await r.incr(dayKey); await r.expire(dayKey, 172800);
    if (dayCount > BOX_DAILY_TOTAL) {
      await r.decr(ipKey);
      await freeStat(r, 'box_full');
      return res.status(429).json({ error: `오늘 준비한 무료 검사 ${BOX_DAILY_TOTAL}회가 모두 마감됐어요. 내일 다시 찾아 주세요.`, limit: 'day' });
    }
  } catch (e) {
    console.error('블랙박스 검사 횟수 확인 실패:', e);
    return res.status(503).json({ error: '잠시 접속이 많아요. 조금 뒤 다시 눌러 주세요.' });
  }
  const refund = async () => { try { await r.decr(ipKey); await r.decr(dayKey); } catch (e) {} };

  const systemPrompt = `당신은 기업·공공기관 서류 심사를 많이 본 자기소개서 코치입니다. 학생이 이미 제출했던 자소서 답변 1개를 보내 '어디서 걸러졌는지' 판독을 받습니다.
면접관은 잘 쓴 사람을 고르기보다 걸러 낼 이유를 먼저 찾는다는 관점으로 봅니다. 실제 탈락 사유는 알 수 없으므로 '가능성'으로 말하고, 단정하지 않습니다.
학생을 탓하지 않고, 버리지 말아야 할 좋은 문장도 반드시 찾아 줍니다. 학생 글에 없는 경험·숫자·이름은 지어내지 않습니다.

[거름망 3단계 — 각각 s는 g(통과) / y(주의) / r(걸림) 중 하나, note는 1~2문장]
1. 형식: 문항에서 벗어난 답, 오탈자, 회사·기관 이름 실수나 다른 회사 이름, 글자 수가 지나치게 모자람
2. 직무 연결: 이 회사·직무여야 하는 이유가 있는지. 회사 이름만 바꾸면 어디에나 낼 수 있는 문장, 조건(안정·연봉·복지)만 말하는 지원 이유는 걸림
3. 근거: 숫자·기간·고유명사·본인 행동·결과가 있는지. '열심히', '최선을' 같은 다짐만 있으면 주의

[작성 규칙]
- 모든 문장은 학생에게 말하듯 부드러운 존댓말. 큰따옴표 대신 작은따옴표를 쓴다.
- verdict: 판독 결과 한 줄. 가장 먼저 걸렸을 단계를 말한다. 예) '2단계 직무 연결에서 멈췄을 가능성이 커요'. 세 단계 모두 g면 '거름망은 통과할 만한 글이에요'로 쓴다.
- summary: 2문장 이내. 잘한 점 1 + 멈췄을 이유 1.
- stop: 면접관이 읽기를 멈췄을 학생의 실제 문장 1개를 글자 그대로 인용(quote)하고, 면접관 눈에 어떻게 읽히는지(why) 1~2문장. 없으면 null.
- keep: 버리지 말고 살릴 학생의 실제 문장을 최대 2개 글자 그대로 인용(quote)하고, 살릴 이유와 어디에 쓰면 좋은지(why) 1문장. 정말 없으면 빈 배열.
- oneFix: 다음 서류에서 하나만 고친다면 무엇을 어떻게 — 2문장 이내. 예시를 줄 때 학생 글에 없는 사실은 [빈칸]으로 둔다.

[JSON 작성 주의] 아래 JSON 하나만 출력한다.
{"verdict":"","summary":"","sieve":[{"k":"형식","s":"g|y|r","note":""},{"k":"직무 연결","s":"g|y|r","note":""},{"k":"근거","s":"g|y|r","note":""}],"stop":{"quote":"","why":""},"keep":[{"quote":"","why":""}],"oneFix":""}`;

  const userMsg = `[이 글의 상태] ${BOX_STAGE[stage]}\n[지원한 회사·기관] ${company || '미입력'}\n[지원 직무] ${job || '미입력'}\n[문항]\n${question}\n\n[학생이 냈던 답변]\n${answer}`;
  // 인용은 학생 글에 실제로 있는 문장만 (AI가 지어낸 인용은 버림)
  const norm = (s) => String(s || '').replace(/\s+/g, '').replace(/['"‘’“”]/g, '');
  const inAnswer = (q) => q && norm(answer).includes(norm(q));
  try {
    let parsed = null;
    for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 1400, system: systemPrompt, messages: [{ role: 'user', content: userMsg }] })
      });
      const data = await response.json();
      if (!response.ok) {
        console.error('Anthropic API 오류:', data);
        await refund();
        return res.status(500).json({ error: aiErrorText(response.status, data) });
      }
      const raw = (data.content || []).map((c) => c.text || '').join('').trim();
      parsed = parseAIJson(raw);
      if (!parsed || !Array.isArray(parsed.sieve)) { console.error(`블랙박스 JSON 변환 실패 (${attempt}번째 시도):`, raw.slice(0, 300)); parsed = null; }
    }
    if (!parsed) { await refund(); return res.status(500).json({ error: 'AI 응답 형식이 올바르지 않습니다. 다시 눌러 주세요.' }); }
    const names = ['형식', '직무 연결', '근거'];
    const sieve = names.map((k, i) => {
      const c = parsed.sieve.find((x) => x && x.k === k) || parsed.sieve[i] || {};
      return { k, s: ['g', 'y', 'r'].includes(c.s) ? c.s : 'y', note: clip(c.note, 240) };
    });
    const st = parsed.stop && inAnswer(parsed.stop.quote) ? { quote: clip(parsed.stop.quote, 200), why: clip(parsed.stop.why, 260) } : null;
    const keep = (Array.isArray(parsed.keep) ? parsed.keep : []).filter((k) => k && inAnswer(k.quote)).slice(0, 2)
      .map((k) => ({ quote: clip(k.quote, 200), why: clip(k.why, 220) }));
    await freeStat(r, 'box_use');
    return res.status(200).json({ verdict: clip(parsed.verdict, 80), summary: clip(parsed.summary, 300), sieve, stop: st, keep, oneFix: clip(parsed.oneFix, 400) });
  } catch (err) {
    console.error('서버 오류:', err);
    await refund();
    return res.status(500).json({ error: '서버 오류가 발생했습니다.' });
  }
}

export default withUsage('resume', 'coach', withOnce('rs', b => ['draft', 'defend', 'finish'].includes(b.mode) ? b.mode : '', handler));
