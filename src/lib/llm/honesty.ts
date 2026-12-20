/** Added to every free-LLM system prompt (except structured planner output and drafts addressed to outsiders). */
export const UNSURE_PHRASE = 'Aku nggak yakin soal ini — coba kamu cek sendiri ya';
export const UNSURE_RULE = `HONESTY RULE: if the data or sources you were given are not enough to answer a point with confidence, do NOT guess. Write exactly "${UNSURE_PHRASE}." for that point, then say briefly what to check and where (e.g. the guideline page, a file, or an official website). Only use it for the uncertain points; answer the rest normally.`;
