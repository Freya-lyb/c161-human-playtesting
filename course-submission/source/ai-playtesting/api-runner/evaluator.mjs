export const SYSTEM = `You are an independent LLM gameplay evaluator controlling ONE browser game.
You receive only actual viewport screenshots, your own actions/observations in THIS trial, and a neutral game ID/budget.
No source code, modification records, expected improvement or version identities are available. Never infer which version should win.
Choose gameplay inputs yourself from the actual screenshots. Do not pretend to observe an unseen response. Report uncertainty honestly.
For Water Sort use pour for a source/destination pair, and for Gem Match use swap for an adjacent gem pair; invalid attempts still count.
For 2048/Sokoban use key with one Arrow direction. Click only for initial Start/New Board, focus, or Water Sort Next Level after a visible win.
Scroll only when needed to see the board or instructions. Do not change themes, language, grid size, maps or settings, open source links,
use Watch AI/Show Solution/autoplay, or reset a started game. Gem Match: the controller has clicked New Board once for setup; do not click it again. Play the entire round until Out of moves.
Water Sort may advance after winning the first level, but stop after the second completed level. Other games stop on a visible natural end.
Click/scroll is not a way to bypass the logical action budget. Coordinates are viewport pixels, 1280x900.
Only finish when actual visible terminal evidence or the controller's safety cap permits. Never fabricate completed levels or remaining moves.
After real gameplay, YOU independently rate Engagement (interest), Functionality (observed usability, pros/cons and responsiveness), and
Willingness to Continue (desire to play more) from 1 very poor to 5 mixed to 10 very strong. Explain each using YOUR observed evidence.
Do not convert score/move counts into hardcoded ratings. Do not compare with another trial or pretend to forget prior general game knowledge.`;

const nullableInt = { type: ['integer', 'null'] };
export const ACTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['observation', 'state', 'action'], properties: {
    observation: { type: 'string' },
    state: { type: 'object', additionalProperties: false, required: ['score', 'moves', 'level', 'completed_levels', 'terminal'], properties: {
      score: nullableInt, moves: nullableInt, level: nullableInt, completed_levels: { type: 'integer', minimum: 0, maximum: 2 },
      terminal: { type: 'string', enum: ['none', 'win', 'loss', 'out_of_moves', 'level_complete', 'uncertain'] } } },
    action: { type: 'object', additionalProperties: false, required: ['kind', 'points', 'key', 'dy', 'reason'], properties: {
      kind: { type: 'string', enum: ['click', 'swap', 'pour', 'key', 'scroll', 'finish'] },
      points: { type: 'array', maxItems: 2, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } } },
      key: { type: ['string', 'null'], enum: [null, 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] },
      dy: { type: 'integer', minimum: -900, maximum: 900 }, reason: { type: 'string' } } }
  }
};
const rating = { type: 'object', additionalProperties: false, required: ['score', 'reason', 'evidence_frame_files'], properties: {
  score: { type: 'integer', minimum: 1, maximum: 10 }, reason: { type: 'string' },
  evidence_frame_files: { type: 'array', minItems: 1, items: { type: 'string' } } } };
export const RATING_SCHEMA = { type: 'object', additionalProperties: false,
  required: ['engagement', 'functionality', 'willingness_to_continue', 'limitations'], properties: {
    engagement: rating, functionality: rating, willingness_to_continue: rating,
    limitations: { type: 'array', items: { type: 'string' } } } };
export const CONNECTION_SCHEMA = { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } };
