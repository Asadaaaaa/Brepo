'use strict';

const {
  today,
  loadBootstrapConfig,
  loadEntities,
  scanRecords,
  isActiveHead,
  daysBetween,
  loadManifest
} = require('./model');
const { listProjects } = require('./projects');

function parseSectionEntry(entry) {
  if (typeof entry === 'string') return { name: entry, limit: 20 };
  const keys = Object.keys(entry || {});
  if (!keys.length) return { name: '', limit: 0 };
  return { name: keys[0], limit: Number(entry[keys[0]] || 10) };
}

function buildBootstrap(root, opts = {}) {
  const cfg = loadBootstrapConfig(root);
  const manifest = loadManifest(root);
  const profileName = opts.profile || cfg.default_profile || 'personal';
  const profile = (cfg.profiles && cfg.profiles[profileName]) || cfg.profiles?.personal || {
    budget_chars: 4800,
    sections: ['critical_guidance', 'pinned_facts', { active_skills: 8 }, { recent_decisions: 5 }]
  };

  const budgetChars = opts.budgetChars
    ? Number(opts.budgetChars)
    : opts.maxTokens
      ? Number(opts.maxTokens) * 4
      : Number(profile.budget_chars || 4800);

  const now = today();
  const staleDays = Number(manifest.settings?.stale_after_days || 180);

  const entities = loadEntities(root);
  const facts = scanRecords(root, 'knowledge/facts', 'fact').filter(isActiveHead);
  const skills = scanRecords(root, 'knowledge/skills', 'skill').filter(isActiveHead);
  const guidance = scanRecords(root, 'knowledge/guidance', 'guidance').filter(isActiveHead);
  const decisions = scanRecords(root, 'knowledge/decisions', 'decision').filter(isActiveHead);
  const events = scanRecords(root, 'knowledge/events', 'event')
    .sort((a, b) => String(b.meta.occurred_at || '').localeCompare(String(a.meta.occurred_at || '')));
  const openSignals = scanRecords(root, 'factory/signals', 'signal')
    .filter((s) => s.meta.status === 'open' || s.meta.status === 'proposed');
  const pendingProposals = scanRecords(root, 'factory/proposals', 'proposal')
    .filter((p) => p.meta.status !== 'published' && p.meta.status !== 'rejected');

  const sectionRenderers = {
    critical_guidance: (limit) => {
      const scopeFilter = profileName === 'executor' ? 'executor' : (profileName === 'curator' ? 'curator' : null);
      const list = guidance
        .filter((g) => !scopeFilter || g.meta.scope === 'all' || g.meta.scope === scopeFilter)
        .sort((a, b) => (a.meta.priority === 'critical' ? -1 : 1) - (b.meta.priority === 'critical' ? -1 : 1))
        .slice(0, limit);
      if (!list.length) return [];
      return ['## Critical Guidance', ...list.map((g) => `- [${g.meta.priority}] **${g.meta.title}**: ${g.meta.policy_rule}`)];
    },
    pinned_facts: (limit) => {
      const list = facts
        .filter((f) => f.meta.pinned)
        .slice(0, limit);
      if (!list.length) return [];
      return ['## Pinned Facts', ...list.map((f) => `- \`${f.meta.entity}.${f.meta.predicate}\`: ${f.meta.value} *(trust: ${f.meta.trust}, valid_from: ${f.meta.valid_from})*`)];
    },
    active_skills: (limit) => {
      const list = skills.slice(0, limit);
      if (!list.length) return [];
      return ['## Active Skills', ...list.map((s) => `- **${s.meta.slug}** (\`${s.path}\`): ${s.meta.summary || s.meta.title}`)];
    },
    recent_decisions: (limit) => {
      const list = decisions
        .sort((a, b) => String(b.meta.decided_at || '').localeCompare(String(a.meta.decided_at || '')))
        .slice(0, limit);
      if (!list.length) return [];
      return ['## Recent Decisions', ...list.map((d) => `- **${d.meta.id}** (${d.meta.decided_at}): ${d.meta.summary}`)];
    },
    active_entities: (limit) => {
      const list = entities.filter((e) => e.status === 'active').slice(0, limit);
      if (!list.length) return [];
      return ['## Active Entities', ...list.map((e) => `- **${e.display_name}** (\`${e.id}\`, ${e.kind}): ${e.summary}`)];
    },
    active_projects: (limit) => {
      const all = listProjects(root).filter((p) => p.status === 'active' || p.status === 'planning' || p.status === 'review');
      const priorityPick = all.filter((p) => p.priority === 'P0' || p.priority === 'P1');
      const list = (priorityPick.length ? priorityPick : all).slice(0, limit);
      if (!list.length) return [];
      return [
        '## Active Projects (summary only — use `project brief <slug>`)',
        ...list.map((p) => `- [${p.priority}] **${p.slug}** (${p.category}/${p.status}${p.schedule && p.schedule.target_date ? `, due ${p.schedule.target_date}` : ''}): ${p.summary}`)
      ];
    },
    recent_events: (limit) => {
      const list = events.slice(0, limit);
      if (!list.length) return [];
      return ['## Recent Events', ...list.map((e) => `- ${String(e.meta.occurred_at || '').slice(0, 10)}: ${e.meta.summary}`)];
    },
    open_signals: (limit) => {
      const list = openSignals.slice(0, limit);
      if (!list.length) return [];
      return ['## Open Signals', ...list.map((s) => `- [${s.meta.severity}] \`${s.meta.id}\` (${s.meta.kind}): ${s.meta.summary}`)];
    },
    pending_proposals: (limit) => {
      const list = pendingProposals.slice(0, limit);
      if (!list.length) return [];
      return ['## Pending Proposals', ...list.map((p) => `- \`${p.meta.id}\` (${p.meta.status}): ${p.meta.title}`)];
    },
    stale_knowledge: (limit) => {
      const stale = [...facts, ...skills, ...guidance].filter((r) => {
        const lc = r.meta.last_confirmed;
        return lc && daysBetween(lc, now) > staleDays;
      }).slice(0, limit);
      if (!stale.length) return [];
      return ['## Stale Knowledge', ...stale.map((r) => `- \`${r.path}\` (last confirmed: ${r.meta.last_confirmed})`)];
    }
  };

  const header = [
    `# Brepo Bootstrap — profile: \`${profileName}\``,
    `> Generated: ${now} | Budget: ${budgetChars} chars (~${Math.ceil(budgetChars / 4)} tokens)`,
    ''
  ].join('\n');

  let output = header;
  const included = [];
  const truncated = [];

  for (const entry of profile.sections || []) {
    const { name, limit } = parseSectionEntry(entry);
    const fn = sectionRenderers[name];
    if (!fn) continue;
    const lines = fn(limit);
    if (!lines.length) continue;

    const block = lines.join('\n') + '\n\n';
    if (output.length + block.length <= budgetChars) {
      output += block;
      included.push(name);
    } else {
      const remaining = budgetChars - output.length;
      if (remaining > 80) {
        output += block.slice(0, remaining - 24).trimEnd() + '\n... *(truncated)*\n';
        included.push(`${name} (partial)`);
      }
      truncated.push(name);
      break;
    }
  }

  return {
    profile: profileName,
    budget_chars: budgetChars,
    used_chars: output.length,
    est_tokens: Math.ceil(output.length / 4),
    included,
    truncated,
    markdown: output.trimEnd() + '\n'
  };
}

module.exports = {
  buildBootstrap
};
