export interface PlanStepLike {
  id: string;
  tool: string;
  input: Record<string, any>;
  why?: string;
}

type SourceRule = { field: string; producers: string[]; required?: boolean };

const MEDIA_TOOLS = ['media.image', 'media.carousel', 'media.video'];
const SOURCE_RULES: Record<string, SourceRule[]> = {
  'media.image': [{ field: 'fromStep', producers: ['social.compose'], required: true }],
  'media.carousel': [{ field: 'fromStep', producers: ['social.compose'], required: true }],
  'media.video': [{ field: 'fromStep', producers: ['social.compose'], required: true }],
  'social.draft': [
    { field: 'fromStep', producers: ['social.compose'] },
    { field: 'mediaFromStep', producers: MEDIA_TOOLS },
  ],
  'media.verify': [{ field: 'fromStep', producers: MEDIA_TOOLS }],
  'document.create': [{ field: 'fromStep', producers: ['document.write'], required: true }],
  'document.verify': [{ field: 'fromStep', producers: ['document.create'] }],
  'spreadsheet.create': [{ field: 'fromStep', producers: ['spreadsheet.analyze'] }],
  'spreadsheet.verify': [{ field: 'fromStep', producers: ['spreadsheet.create'] }],
};

/**
 * Checks step references before any tool in a plan can run. Stale references
 * are repaired only when exactly one earlier step has the required output type.
 */
export function validatePlanReferences(input: PlanStepLike[]): { steps: PlanStepLike[]; errors: string[] } {
  const steps = input.map((step) => ({ ...step, input: structuredClone(step.input ?? {}) }));
  const errors: string[] = [];
  const indices = new Map<string, number>();

  steps.forEach((step, index) => {
    if (indices.has(step.id)) errors.push(`duplicate step id "${step.id}"`);
    else indices.set(step.id, index);
  });

  const findTypedSource = (index: number, field: string, producers: string[], required: boolean) => {
    const step = steps[index];
    const value = step.input[field];
    if (value === undefined || value === null || value === '') {
      if (!required) return;
    } else {
      const targetIndex = indices.get(String(value));
      if (targetIndex !== undefined && targetIndex < index && producers.includes(steps[targetIndex].tool)) return;
    }

    const candidates = steps.slice(0, index).filter((candidate) => producers.includes(candidate.tool));
    if (candidates.length === 1) {
      step.input[field] = candidates[0].id;
      return;
    }
    const name = value ? `"${String(value)}"` : '(missing)';
    errors.push(candidates.length > 1
      ? `${step.id} ${step.tool}.${field} points to ${name}; ${candidates.length} earlier compatible outputs make the reference ambiguous`
      : `${step.id} ${step.tool}.${field} points to ${name}; no earlier compatible output exists`);
  };

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const rules = SOURCE_RULES[step.tool] ?? [];
    for (const rule of rules) findTypedSource(index, rule.field, rule.producers, !!rule.required);

    const fromStep = step.input.fromStep;
    if (typeof fromStep === 'string') {
      const sourceIndex = indices.get(fromStep);
      if (sourceIndex === undefined || sourceIndex >= index) {
        if (!rules.some((rule) => rule.field === 'fromStep')) errors.push(`${step.id} ${step.tool}.fromStep must reference an earlier step`);
      }
    }

    const use = step.input.use;
    if (Array.isArray(use)) {
      for (const key of use) {
        const sourceIndex = indices.get(String(key));
        if (sourceIndex === undefined || sourceIndex >= index) errors.push(`${step.id} ${step.tool}.use references missing or later step "${String(key)}"`);
      }
    }

    const mediaFromStep = step.input.mediaFromStep;
    if (step.tool === 'social.draft' && typeof mediaFromStep === 'string') {
      const mediaIndex = indices.get(mediaFromStep);
      if (mediaIndex !== undefined && mediaIndex < index && MEDIA_TOOLS.includes(steps[mediaIndex].tool)) {
        const format = step.input.format;
        const expected = format === 'reel' ? 'media.video' : format === 'carousel' ? 'media.carousel' : format === 'post' || format === 'story' ? 'media.image' : null;
        if (expected && steps[mediaIndex].tool !== expected) errors.push(`${step.id} social.draft format "${format}" requires ${expected}, received ${steps[mediaIndex].tool}`);
        const verified = steps.slice(mediaIndex + 1, index).some((candidate) => candidate.tool === 'media.verify' && candidate.input.fromStep === mediaFromStep);
        if (!verified) errors.push(`${step.id} social.draft mediaFromStep "${mediaFromStep}" has no earlier media.verify step`);
      }
    }

    const visitRefs = (value: unknown): void => {
      if (typeof value === 'string') {
        const match = /^\$(\w+)\.[\w.]+$/.exec(value);
        if (match) {
          const sourceIndex = indices.get(match[1]);
          if (sourceIndex === undefined || sourceIndex >= index) errors.push(`${step.id} ${step.tool} references missing or later output "${value}"`);
        }
      } else if (Array.isArray(value)) value.forEach(visitRefs);
      else if (value && typeof value === 'object') Object.values(value).forEach(visitRefs);
    };
    visitRefs(step.input);
  }

  return { steps, errors: [...new Set(errors)] };
}
