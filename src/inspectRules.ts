import type { CommandBus, Status } from './orchestrator/commands.ts';

type Catalog = Status['configCategories'];
type Rule = { category: string; name: string };

const normalize = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** Keep the category with the name. A local save may share a shipped name. */
export function matchingRules(catalog: Catalog, folder: string, search: string): Rule[] {
  const words = normalize(search).trim().split(/\s+/);
  const matches: Rule[] = [];
  for (const [category, names] of Object.entries(catalog)) {
    if (folder && category !== folder) continue;
    for (const name of names) {
      const label = normalize(category + ' ' + name);
      if (words.every(word => label.includes(word))) matches.push({ category, name });
    }
  }
  return matches;
}

/** This list only reads the same catalog the Saves menu uses. No preview on
 * focus, search or hover. Only an explicit choice invokes the usual load path. */
export function createInspectRules(bus: Pick<CommandBus, 'dispatch'>) {
  let status: Status | undefined;
  let listed: Catalog | undefined;
  let loading = false;

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'inspect-rule';
  button.title = 'Choose rule';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'inspect-rule-picker');
  button.innerHTML = 'Rule <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M2 4.25 6 8l4-3.75" stroke="currentColor" fill="none" stroke-width="1.5" stroke-linecap="round"/></svg>';

  const dialog = document.createElement('dialog');
  dialog.id = 'inspect-rule-picker';
  dialog.setAttribute('aria-labelledby', 'inspect-rule-title');
  dialog.innerHTML = `
    <style>
      :where(#inspect-rule) {
        border:1px solid #ffffff36;border-radius:22px;min-height:40px;padding:0 14px;
        background:#191b20dc;color:#f5f6fa;cursor:pointer;font:500 14px system-ui,sans-serif;
        display:inline-flex;align-items:center;gap:7px;pointer-events:auto
      }
      #inspect-rule-picker {
        box-sizing:border-box;width:min(420px,94vw);height:min(610px,85dvh);
        padding:16px;margin:auto;border:1px solid #ffffff29;border-radius:20px;
        background:rgba(23,24,28,.97);color:#f6f7fc;font:14px/1.35 system-ui,sans-serif;
        color-scheme:dark;box-shadow:0 18px 70px #0009;pointer-events:auto;overflow:auto;
      }
      #inspect-rule-picker[open] {display:flex;flex-direction:column;gap:10px}
      #inspect-rule-picker::backdrop {background:#0005}
      #inspect-rule-picker :is(button,input,select) {
        color:inherit;background:#ffffff0d;border:1px solid #ffffff23;
        font:inherit;padding:0 11px;min-height:40px;border-radius:10px;min-width:0;
        box-sizing:border-box;cursor:pointer
      }
      #inspect-rule-picker :focus-visible {outline:2px solid #9dc6ff;outline-offset:-2px}
      #inspect-rule-picker button:disabled {opacity:.58;cursor:default}
      #inspect-rule-picker header,#inspect-rule-picker section {
        display:flex;align-items:center;justify-content:space-between;gap:10px
      }
      #inspect-rule-picker h2 {margin:0;font-size:20px;font-weight:550}
      #inspect-rule-picker header button {font-size:22px;width:40px;background:none;border:0}
      #inspect-rule-picker section button {color:#b9d5ff;flex:none;font-weight:550}
      #inspect-rule-picker strong {font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #inspect-rule-picker small {display:block;font-size:13px;color:#b4b8c3}
      #inspect-rule-picker input {font-size:16px;flex:1;cursor:text}
      #inspect-rule-picker select {width:37%;background:#2b2d34}
      #inspect-rule-picker .choices {overflow:auto;overscroll-behavior:contain;min-height:85px}
      #inspect-rule-picker .choices h3 {
        position:sticky;top:0;background:#22242a;color:#c2c8d6;
        margin:0;padding:6px 10px;font-size:13px;font-weight:550
      }
      #inspect-rule-picker .choices button {
        width:100%;margin:0;display:block;border:0;min-height:42px;
        background:none;text-align:left;overflow-wrap:anywhere
      }
      #inspect-rule-picker button:enabled:is(:hover,:focus-visible) {background:#ffffff15}
      #inspect-rule-picker [role="alert"] {color:#ffbcba;overflow-wrap:anywhere}
      #inspect-rule-picker [role="alert"]:empty {display:none}
      @media(max-height:490px) {
        #inspect-rule-picker {height:94dvh;gap:6px;padding:10px 14px}
        #inspect-rule-picker .hint {display:none}
      }
    </style>
    <header><h2 id="inspect-rule-title">Choose rule</h2><button type="button" aria-label="Close" autofocus>×</button></header>
    <section><strong></strong><button type="button"></button></section>
    <small class="hint">Choosing a save restarts the particles with its rules and stops automatic changes.</small>
    <section>
      <input type="search" placeholder="Search rules" aria-label="Search rules" autocomplete="off" spellcheck="false">
      <select aria-label="Folder"></select>
    </section>
    <small role="status"></small>
    <div role="alert"></div>
    <div class="choices" role="group" aria-label="Saved rules"></div>
  `;
  document.body.append(dialog);
  const current = dialog.querySelector('strong')!;
  const action = dialog.querySelector<HTMLButtonElement>('section button')!;
  const query = dialog.querySelector('input')!;
  const folder = dialog.querySelector('select')!;
  const count = dialog.querySelector<HTMLElement>('[role="status"]')!;
  const error = dialog.querySelector<HTMLElement>('[role="alert"]')!;
  const choices = dialog.querySelector<HTMLElement>('.choices')!;

  function render() {
    if (!status) return;
    const catalog = status.configCategories;
    if (listed !== catalog) {
      const prior = folder.value;
      folder.replaceChildren(new Option('All folders', ''));
      for (const category of Object.keys(catalog)) folder.add(new Option(category, category));
      folder.value = Object.hasOwn(catalog, prior) ? prior : '';
      listed = catalog;
    }
    const matches = matchingRules(catalog, folder.value, query.value);
    const fragment = document.createDocumentFragment();
    let group: string | undefined;
    for (const { category, name } of matches) {
      if (category !== group) {
        const title = document.createElement('h3');
        title.textContent = group = category;
        fragment.append(title);
      }
      const row = document.createElement('button');
      row.type = 'button';
      row.textContent = name;
      row.onclick = () => {
        if (loading || status?.configBusy) return;
        loading = true;
        error.textContent = '';
        count.textContent = 'Loading ' + name + '…';
        bus.dispatch({kind:'loadConfig', category, name});
      };
      fragment.append(row);
    }
    choices.replaceChildren(fragment);
    choices.scrollTop = 0;
    count.textContent = matches.length
      ? matches.length + (matches.length === 1 ? ' rule' : ' rules')
      : 'No matching rules. Try another folder or search.';
  }

  function update(frame: Status) {
    status = frame;
    if (!dialog.open) return;
    if (loading && !frame.configBusy) {
      loading = false;
      if (!frame.saveError) { dialog.close(); return; }
      error.textContent = frame.saveError;
      render();
    }
    if (listed !== frame.configCategories) render();
    const { evolve, morph, mutationDrift } = frame;
    const moving = evolve.running || morph.playing || mutationDrift.running;
    const label = evolve.running
      ? ['Evolving', evolve.focusName].filter(Boolean).join(' · ')
      : morph.playing ? 'Morph playback'
      : mutationDrift.running ? 'Mutation drift'
      : frame.projectName === 'Evolving' ? 'Current rule' : frame.projectName || frame.preset;
    const act = moving ? 'Hold rule' : 'Auto-evolve';
    if (current.textContent !== label) current.title = current.textContent = label;
    if (action.textContent !== act) action.textContent = act;
    const disabled = loading || !!frame.configBusy || (!moving && !evolve.ready);
    if (action.disabled !== disabled) action.disabled = disabled;
  }

  action.onclick = () => {
    if (!status || loading || status.configBusy) return;
    const { evolve, morph, mutationDrift } = status;
    if (evolve.running) bus.dispatch({kind:'evolveStop'});
    if (morph.playing) bus.dispatch({kind:'morphStop'});
    if (mutationDrift.running) bus.dispatch({kind:'mutationDrift', running:false});
    if (!evolve.running && !morph.playing && !mutationDrift.running) bus.dispatch({kind:'evolveStart'});
    dialog.close();
  };

  function open() {
    if (dialog.open) return;
    query.value = folder.value = error.textContent = '';
    loading = false;
    listed = undefined;
    dialog.showModal();
    if (status) update(status);
    if (matchMedia('(pointer:fine)').matches) query.focus();
  }
  button.onclick = open;
  dialog.querySelector('header button')!.addEventListener('click', () => dialog.close());
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  };
  // Keep shortcuts in the modal from activating global simulation hotkeys.
  dialog.onkeydown = event => {
    event.stopPropagation();
    if (event.target === query && event.key === 'ArrowDown') {
      event.preventDefault();
      choices.querySelector('button')?.focus();
    }
  };
  button.onkeydown = event => {
    if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
  };
  query.oninput = folder.onchange = render;

  return { button, open, update };
}
