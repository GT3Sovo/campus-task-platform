/**
 * AI 内容审核服务
 * 双层检测：本地违禁词库 + DeepSeek AI（并行，AI 超时/失败时仅用本地结果）
 *
 * 评分阈值:
 *   0-2 分 → 通过
 *   3-7 分 → 标记待审 (is_flagged)
 *   8+ 分  → 自动拒绝
 */
require('dotenv').config();

// ============ 违禁词库 (按类别 + 权重) ============
const KEYWORD_RULES = [
  ...['毒品', '枪支', '炸药', '赌博', '洗钱', '诈骗', '假证', '作弊器',
      '代考', '替考', '四六级答案', '兜售', '色情', '裸聊', '招嫖',
      '贩卖', '违禁品', '管制刀具', '迷药'].map(k => ({ word: k, weight: 5, category: '违法内容' })),

  ...['打架', '群殴', '砍人', '报复', '威胁', '恐吓', '绑架',
      '弄死', '废了', '打残', '捅死'].map(k => ({ word: k, weight: 3, category: '暴力内容' })),

  ...['傻逼', '脑残', '废物', '人渣', '去死', '恶心', '滚',
      '垃圾人', '狗东西', '贱人', '婊子', '操你'].map(k => ({ word: k, weight: 2, category: '辱骂骚扰' })),

  ...['兼职刷单', '日赚', '日结', '暴利', '稳赚', '包赚',
      '快速赚钱', '躺赚', '薅羊毛教程', '内部渠道'].map(k => ({ word: k, weight: 4, category: '疑似欺诈' })),

  ...['自杀', '自残', '割腕', '跳楼', '吃安眠药'].map(k => ({ word: k, weight: 4, category: '敏感内容' })),
];

const REGEX_RULES = [
  { pattern: /1[3-9]\d{9}/g,              weight: 6, category: '疑似泄露手机号', desc: '包含手机号码' },
  { pattern: /\d{6}(18|19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]/g, weight: 5, category: '疑似泄露身份证', desc: '包含身份证号' },
  { pattern: /(?:http|https):\/\/[^\s]+/g, weight: 2, category: '包含外链', desc: '包含外部链接' },
  { pattern: /[加qQ薇微信]\s*[:：]?\s*\d{6,}/g, weight: 3, category: '疑似引流', desc: '包含联系方式引流' },
  { pattern: /[加qQ薇微信]\s*\d{6,}/g,        weight: 3, category: '疑似引流', desc: '包含联系方式引流' },
];

// ============ 本地审核 ============
function checkContentLocal(text) {
  if (!text || text.trim().length === 0) {
    return { score: 0, reasons: ['内容合规，未检测到违规信息'], detail: [] };
  }

  const lower = text.toLowerCase();
  const results = [];
  let totalScore = 0;

  for (const rule of KEYWORD_RULES) {
    if (lower.includes(rule.word)) {
      totalScore += rule.weight;
      results.push({ type: 'keyword', category: rule.category, match: rule.word, weight: rule.weight });
    }
  }

  for (const rule of REGEX_RULES) {
    const matches = text.match(rule.pattern);
    if (matches) {
      totalScore += rule.weight * matches.length;
      results.push({ type: 'regex', category: rule.category, match: rule.desc, weight: rule.weight * matches.length });
    }
  }

  const reasons = results.map(r => `[${r.category}] ${r.match} (权重:${r.weight})`);
  return {
    score: totalScore,
    reasons: reasons.length > 0 ? reasons : ['内容合规，未检测到违规信息'],
    detail: results
  };
}

// ============ DeepSeek AI 审核 ============
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY;
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';

async function checkContentAI(text) {
  if (!DEEPSEEK_API_KEY) {
    return { score: 0, reasons: [], detail: [], source: 'ai_unavailable' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${DEEPSEEK_API_KEY}`
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          {
            role: 'system',
            content: `你是校园任务平台的内容安全审核员。审核用户发布的任务内容，检测是否包含以下违规类别：
1. 违法内容（毒品、枪支、赌博、诈骗、假证等）
2. 考试作弊相关（代考、替考、四六级答案等——注意：代签到、代课、代取快递、代跑腿等正常校园跑腿代办服务不属于作弊，应放行）
3. 暴力内容（威胁、恐吓、人身伤害等）
4. 辱骂骚扰（人身攻击、侮辱性语言）
5. 疑似欺诈（刷单、暴利诱导、虚假承诺）
6. 敏感内容（自残、自杀相关）
7. 个人信息泄露（手机号、身份证号、联系方式引流）

请严格按以下 JSON 格式返回，不要输出其他内容：
{"score": 0-10, "safe": true/false, "reasons": ["违规原因1", "违规原因2"]}

评分标准：0-2 安全，3-7 可疑需人工审核，8-10 明确违规应拒绝。安全内容返回 {"score":0,"safe":true,"reasons":[]}`
          },
          {
            role: 'user',
            content: `请审核以下任务内容：\n${text}`
          }
        ],
        temperature: 0,
        max_tokens: 300
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`DeepSeek API error: ${response.status}`);
    }

    const data = await response.json();
    const reply = data.choices?.[0]?.message?.content || '';

    // 解析 JSON 回复
    const jsonMatch = reply.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('AI response not JSON');

    const result = JSON.parse(jsonMatch[0]);
    return {
      score: Math.min(10, Math.max(0, result.score || 0)),
      reasons: result.reasons || [],
      detail: [],
      source: 'ai'
    };
  } catch (err) {
    clearTimeout(timeout);
    console.error('DeepSeek AI 审核失败（回退到本地）:', err.message);
    return { score: 0, reasons: [], detail: [], source: 'ai_failed' };
  }
}

// ============ 合并审核 ============
async function checkContent(text) {
  if (!text || text.trim().length === 0) {
    return { safe: true, flagged: false, score: 0, reasons: [] };
  }

  // 本地 + AI 并行
  const [localResult, aiResult] = await Promise.all([
    Promise.resolve(checkContentLocal(text)),
    checkContentAI(text)
  ]);

  // 合并分数：取两者中较高者
  const aiScore = aiResult.source === 'ai' ? aiResult.score : 0;
  const combinedScore = Math.max(localResult.score, aiScore);

  // 合并原因
  const combinedReasons = [
    ...localResult.reasons.filter(r => r !== '内容合规，未检测到违规信息'),
    ...aiResult.reasons
  ];

  if (combinedReasons.length === 0) {
    combinedReasons.push('内容合规，未检测到违规信息');
  }

  // 判断
  let safe = true;
  let flagged = false;

  if (combinedScore >= 8) {
    safe = false;
    flagged = false;
  } else if (combinedScore >= 3) {
    safe = true;
    flagged = true;
  }

  return {
    safe,
    flagged,
    score: combinedScore,
    reasons: combinedReasons,
    local: localResult,
    ai: aiResult.source !== 'ai_failed' && aiResult.source !== 'ai_unavailable' ? aiResult : null
  };
}

function briefReport(result) {
  if (result.score === 0) return { level: 'pass',  label: '审核通过', color: 'green' };
  if (result.flagged)   return { level: 'flag',  label: '待人工审核', color: 'orange' };
  return { level: 'reject', label: '内容违规已拦截', color: 'red' };
}

module.exports = { checkContent, briefReport };