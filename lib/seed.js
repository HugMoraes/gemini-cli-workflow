'use strict';
// Creates one example workflow on first start so the editor is not empty.
const path = require('path');
const store = require('./store');

function example() {
  const A = (id, name, x, y, config) => ({ id, type: 'agent', name, x, y, config });
  return {
    id: 'wf_example',
    name: 'Example: parallel review',
    description: 'Three agents review the same input in parallel, each with its own prompt and context. A fourth agent combines their findings.',
    defaults: { cwd: '' },
    library: {
      subagents: [
        {
          id: 'sa_example',
          name: 'fact-checker',
          description: 'Verifies specific factual claims. Use when a statement needs to be checked before it is reported.',
          tools: 'google_web_search\nweb_fetch',
          model: '',
          temperature: 0.2,
          maxTurns: 10,
          timeoutMins: 5,
          prompt: 'You verify factual claims. For each claim, search for evidence, then answer: claim, verdict (supported / contradicted / unverifiable), and the source.',
        },
      ],
      skills: [
        {
          id: 'sk_example',
          name: 'report-format',
          description: 'House style for final reports. Use whenever a final report or summary is written.',
          body: '# Report format\n\n1. Start with a one-paragraph verdict.\n2. Then a table: Finding | Severity | Raised by.\n3. End with at most five recommended next steps.',
        },
      ],
      mcpServers: [],
    },
    nodes: [
      { id: 'n_in', type: 'input', name: 'Input', x: 40, y: 220, config: { defaultValue: 'Paste a design proposal, a diff, or any text to review.' } },
      A('n_sec', 'Security reviewer', 330, 40, {
        workspace: 'isolated',
        prompt: 'Review the following for security problems. List concrete risks only.\n\n{{input}}',
        approvalMode: 'plan',
        contextMd: 'You are a security reviewer. Be specific; cite the part of the text each finding refers to.',
      }),
      A('n_perf', 'Performance reviewer', 330, 220, {
        workspace: 'isolated',
        prompt: 'Review the following for performance and scalability problems.\n\n{{input}}',
        approvalMode: 'plan',
        contextMd: 'You are a performance engineer. Quantify impact where you can.',
      }),
      A('n_ux', 'Clarity reviewer', 330, 400, {
        workspace: 'isolated',
        prompt: 'Review the following for clarity: what would confuse a new reader?\n\n{{input}}',
        approvalMode: 'plan',
        contextMd: 'You are a technical editor.',
      }),
      A('n_sum', 'Coordinator', 650, 220, {
        workspace: 'isolated',
        prompt: 'Three reviewers examined the same material. Combine their findings into one report, removing duplicates and ranking by severity.\n\n{{input}}',
        skills: ['sk_example'],
        subagents: ['sa_example'],
      }),
      { id: 'n_out', type: 'output', name: 'Report', x: 960, y: 220, config: { filePath: '' } },
    ],
    edges: [
      { id: 'e1', from: 'n_in', fromPort: 'out', to: 'n_sec' },
      { id: 'e2', from: 'n_in', fromPort: 'out', to: 'n_perf' },
      { id: 'e3', from: 'n_in', fromPort: 'out', to: 'n_ux' },
      { id: 'e4', from: 'n_sec', fromPort: 'out', to: 'n_sum' },
      { id: 'e5', from: 'n_perf', fromPort: 'out', to: 'n_sum' },
      { id: 'e6', from: 'n_ux', fromPort: 'out', to: 'n_sum' },
      { id: 'e7', from: 'n_sum', fromPort: 'out', to: 'n_out' },
    ],
  };
}

// "Handle one task" + "One run per task": the For each pattern, with named inputs.
function taskExamples() {
  const agent = (prompt) => ({ prompt, approvalMode: 'plan', workspace: 'isolated', session: 'fresh' });
  const worker = {
    id: 'wf_task_worker',
    name: 'Example: handle one task',
    description: 'Receives ONE task as its input and works on it. Called once per task by "Example: one run per task".',
    nodes: [
      { id: 'n_in', type: 'input', name: 'Task', x: 40, y: 120, config: { defaultValue: 'Write the release notes' } },
      { id: 'n_do', type: 'agent', name: 'Do the task', x: 320, y: 120, config: agent('Carry out this task and report what you did in three sentences or fewer.\n\nTask: {{input}}') },
      { id: 'n_out', type: 'output', name: 'Task result', x: 620, y: 120, config: {} },
    ],
    edges: [
      { id: 'e1', from: 'n_in', fromPort: 'out', to: 'n_do' },
      { id: 'e2', from: 'n_do', fromPort: 'out', to: 'n_out' },
    ],
  };
  const fanout = {
    id: 'wf_task_fanout',
    name: 'Example: one run per task',
    description: 'Splits a task list and runs "Example: handle one task" once per task, then summarizes. To use real tasks, put an agent that fetches them between Task list and Each task.',
    nodes: [
      { id: 'n_in', type: 'input', name: 'Task list', x: 40, y: 160, config: { defaultValue: '- Fix the login bug\n- Write the release notes\n- Update dependencies' } },
      { id: 'n_each', type: 'foreach', name: 'Each task', x: 320, y: 80, config: { workflowId: 'wf_task_worker', split: 'auto', itemInput: 'Task {{index}} of {{count}}: {{item}}', concurrency: 2, maxItems: 50, onError: 'continue', join: 'text' } },
      { id: 'n_sum', type: 'agent', name: 'Summary', x: 620, y: 160, config: agent('These tasks were requested:\n{{in.tasks}}\n\nThis is what was done for each:\n{{in.results}}\n\nWrite a short status report.') },
      { id: 'n_out', type: 'output', name: 'Report', x: 920, y: 160, config: {} },
    ],
    edges: [
      { id: 'e1', from: 'n_in', fromPort: 'out', to: 'n_each' },
      { id: 'e2', from: 'n_each', fromPort: 'out', to: 'n_sum', alias: 'results', include: false },
      { id: 'e3', from: 'n_in', fromPort: 'out', to: 'n_sum', alias: 'tasks', include: false },
      { id: 'e4', from: 'n_sum', fromPort: 'out', to: 'n_out' },
    ],
  };
  return [worker, fanout];
}

// Examples are created once per version, so deleting one does not bring it back.
function seed() {
  const file = path.join(store.DIRS.data, 'seed.json');
  const state = store.readJson(file, null) || { v: store.listWorkflows().length ? 1 : 0 };
  if (state.v < 1) store.saveWorkflow(example());
  if (state.v < 2) for (const wf of taskExamples()) if (!store.getWorkflow(wf.id)) store.saveWorkflow(wf);
  // v3: examples saved before blocks stored their workspace mode. They were designed for
  // private workspaces (the parallel review uses library skills/sub-agents), so pin them.
  if (state.v < 3) {
    for (const id of ['wf_example', 'wf_task_worker', 'wf_task_fanout']) {
      const wf = store.getWorkflow(id);
      if (!wf || wf.id !== id) continue;
      let changed = false;
      for (const n of wf.nodes) if (n.type === 'agent' && !n.config.workspace) { n.config.workspace = 'isolated'; changed = true; }
      if (changed) store.saveWorkflow(wf);
    }
  }
  if (state.v !== 3) store.writeJson(file, { v: 3 });
}

module.exports = { seed };
