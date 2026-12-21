// A Read Her, pp. 6–7. All three scripts share one sequence, including
// the CZN chart, which runs down columns. Sort only when building the menu.
const signs = 'A B C D E G H I J K L M N O P Q U R S T V F X W Y Z Ph Ix Ion Wy Pip Tek'.split(' ');
const ranks = new Map(signs.map((sign, index) => [sign, index]));

function signRank(name: string): number {
  // Wild rows carry a script prefix. Their last token is still the sign.
  return ranks.get(name.slice(name.lastIndexOf(' ') + 1)) ?? signs.length;
}

export function xenolexEntries(names: readonly string[], prefix: string): string[] {
  return names.filter(name => name.startsWith(prefix))
    .sort((a, b) => signRank(a) - signRank(b));
}

/** Keep full manifest identities for loading, while showing short names inside each group. */
export function xenolexFolder(
  names: readonly string[],
  makeRow: (name: string, label: string) => HTMLElement,
  mobile: boolean,
): HTMLElement {
  const root = document.createElement('div');
  root.style.cssText = 'min-width:0;max-width:100%;color:#e8e8ea;white-space:normal;';

  function disclosure(
    parent: HTMLElement,
    label: string,
    group = '',
  ): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    if (group) button.dataset['xenolexGroup'] = group;
    else button.dataset['xenolexFolder'] = '';
    button.style.cssText =
      'display:flex;align-items:center;gap:7px;text-align:left;width:100%;box-sizing:border-box;' +
      'border:0;cursor:pointer;color:inherit;overflow-wrap:anywhere;outline-offset:-2px;' +
      'font:500 ' + (mobile ? 12 : 11) + 'px system-ui,sans-serif;' +
      'min-height:' + (mobile ? 40 : 26) + 'px;padding:5px 8px 5px ' + (group ? 12 : 10) + 'px;' +
      'background:' + (group ? 'transparent' : 'rgba(255,255,255,.06)') + ';';
    const arrow = document.createElement('span');
    arrow.style.cssText =
      'flex:none;border:4px solid transparent;border-right:0;border-left:5px solid #acafbd;';
    button.append(arrow, label);
    const body = document.createElement('div');
    body.setAttribute('role', 'group');
    body.setAttribute('aria-label', label);
    const expand = (open: boolean): void => {
      body.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      arrow.style.transform = open ? 'rotate(90deg)' : '';
    };
    expand(group === 'Wild');
    button.addEventListener('click', () => expand(body.hidden));
    parent.append(button, body);
    return body;
  }

  const catalog = disclosure(root, `Xenolex (${names.length})`);
  for (const group of ['Wild', 'Abrahadabra', 'Ogdoad', 'CZN']) {
    const wild = group === 'Wild';
    const prefix = wild ? 'Wild - ' : `Guided - ${group} `;
    const entries = xenolexEntries(names, prefix);
    if (entries.length === 0) continue;
    if (group === 'Abrahadabra') {
      const guided = document.createElement('div');
      guided.textContent = 'Guided';
      guided.style.cssText = 'border-top:1px solid #ffffff24;margin-top:5px;padding:9px 12px 3px;' +
        'font:10px system-ui,sans-serif;color:#b6becd;letter-spacing:0.5px;text-transform:uppercase';
      catalog.append(guided);
    }
    const body = disclosure(catalog, wild ? 'Wild (' + entries.length + ')' : group, group);
    if (!wild) {
      body.setAttribute('aria-label', 'Guided · ' + group);
      body.previousElementSibling?.setAttribute('aria-label', 'Guided · ' + group);
    }
    for (const name of entries) {
      const row = makeRow(name, name.slice(prefix.length));
      row.style.paddingLeft = '24px';
      row.style.whiteSpace = 'normal';
      row.style.overflowWrap = 'anywhere';
      row.style.outlineOffset = '-2px';
      if (mobile) row.style.minHeight = '30px';
      // Studio's browserRow is a div. Keep its existing click, preview and commit handlers.
      if (row.tagName !== 'BUTTON') {
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          if (!event.repeat) row.click();
        });
      }
      body.append(row);
    }
  }
  return root;
}
