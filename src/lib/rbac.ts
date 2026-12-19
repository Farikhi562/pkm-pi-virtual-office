export type Division = 'LEAD' | 'OPERATIONS' | 'FINANCE' | 'TECHNICAL';
export type Perm =
  | 'team.manage' | 'provider.manage' | 'project.manage'
  | 'task.create' | 'task.update.any' | 'task.update.own'
  | 'proposal.edit.any' | 'proposal.edit.own'
  | 'finance.write' | 'finance.config'
  | 'ops.write' | 'partner.write' | 'social.write' | 'social.approve'
  | 'tech.write'
  | 'agent.use.product' | 'agent.use.operations' | 'agent.use.finance' | 'agent.use.technical' | 'agent.use.coordinator'
  | 'agent.delegate.coordinator'
  | 'approval.project' | 'approval.finance' | 'approval.external' | 'approval.social' | 'approval.destructive'
  | 'upload';

const COMMON: Perm[] = ['task.create', 'task.update.own', 'proposal.edit.own', 'agent.use.coordinator', 'upload'];

export const DIVISION_PERMS: Record<Division, Perm[]> = {
  LEAD: [], // ADMIN role gets everything
  OPERATIONS: [...COMMON, 'ops.write', 'partner.write', 'social.write', 'social.approve', 'agent.use.operations', 'approval.external', 'approval.social'],
  FINANCE: [...COMMON, 'finance.write', 'agent.use.finance', 'approval.finance'],
  TECHNICAL: [...COMMON, 'tech.write', 'agent.use.technical'],
};

export interface Actor { id: string; role: string; division: string }

export function can(actor: Actor | null | undefined, perm: Perm): boolean {
  if (!actor) return false;
  if (actor.role === 'ADMIN') return true;
  return (DIVISION_PERMS[actor.division as Division] ?? COMMON).includes(perm);
}

export function canUseAgent(actor: Actor, agentId: string) {
  return can(actor, `agent.use.${agentId}` as Perm);
}

export function canDecide(actor: Actor, domain: string) {
  return can(actor, `approval.${domain}` as Perm);
}

export class ForbiddenError extends Error {
  constructor(msg = 'You do not have permission for this action.') { super(msg); }
}
export function assertCan(actor: Actor | null | undefined, perm: Perm) {
  if (!can(actor, perm)) throw new ForbiddenError(`Permission "${perm}" is required.`);
}
