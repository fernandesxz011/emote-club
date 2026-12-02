import React, {useEffect, useMemo, useRef, useState} from 'react';
import emotes from './data.json';

const categories = [
  ['Raiva', '#FF5A4E', 'Irritação, birra e bronca.'],
  ['Dança', '#FF7A3D', 'Passos e ritmo para celebrar.'],
  ['Muito feliz', '#FFB020', 'Comemoração com tudo.'],
  ['Feliz', '#FFD93D', 'Alegria leve e boas notícias.'],
  ['Confirmação', '#A6E04F', 'Sim, certo, combinado.'],
  ['Confiança', '#4FD69A', 'Postura, presença e poder.'],
  ['Cumprimentos', '#2FCBC0', 'Oi, tchau e aceno.'],
  ['Descanso', '#8FDDF5', 'Pausa, sono e calma.'],
  ['Triste', '#7DAEFF', 'Desânimo e decepção.'],
  ['Muito triste', '#7A8BFF', 'Choro e desamparo.'],
  ['Medo', '#B9A3E6', 'Susto, recuo e tremor.'],
  ['Surpresa', '#D08BFF', 'Dúvida, choque e “opa”.'],
  ['Negação', '#FF8FC8', 'Não, recusa e discordância.'],
];

const categoryByName = new Map(categories.map(([name, color, description]) => {
  const items = emotes.filter(item => item.c === name);
  const tagCounts = new Map();
  for (const item of items) {
    for (const tag of item.t) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  }
  return [name, {
    color, description, count: items.length, example: items[0],
    tags: [...tagCounts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([tag]) => tag),
  }];
}));
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const searchableEmotes = emotes.map(item => ({
  item, text: normalize([item.n, item.c, item.d, ...item.t].join(' ')),
}));
const knownIds = new Set(emotes.map(item => item.id));
const savedKey = 'emoteclub.redesign.saved.v1';

function readSaved() {
  try {
    const stored = JSON.parse(localStorage.getItem(savedKey));
    if (stored?.version === 1 && Array.isArray(stored.ids)) {
      return new Set(stored.ids.filter(id => typeof id === 'string' && knownIds.has(id)));
    }
  } catch {
    // The preview remains usable when browser storage is blocked or malformed.
  }
  return new Set();
}

function useCopy() {
  const [message, setMessage] = useState('');
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(id) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(id);
      copied = true;
    } catch {
      const previousFocus = document.activeElement;
      const field = document.createElement('textarea');
      field.value = id;
      field.readOnly = true;
      field.style.cssText = 'position:fixed;left:0;top:0;opacity:0';
      // Elements outside a modal dialog are inert, including a body-level fallback.
      (document.querySelector('dialog[open]') || document.body).append(field);
      field.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      field.remove();
      if (previousFocus instanceof HTMLElement) previousFocus.focus({preventScroll: true});
    }
    clearTimeout(timer.current);
    setMessage(copied ? 'ID ' + id + ' copiado' : 'Não foi possível copiar. ID do catálogo: ' + id);
    timer.current = setTimeout(() => setMessage(''), copied ? 2200 : 6500);
  }
  return [message, copy];
}

function Lineup({current, select}) {
  return <div className="lineup" role="group" aria-label="Escolha uma emoção">
    {categories.map(([name, color], index) => {
      const category = categoryByName.get(name);
      const selected = current === name;
      return <button key={name} className={'panel' + (selected ? ' on' : '')}
        style={{'--c': color, '--i': index}} aria-label={name + ': ' + category.count + ' emotes'}
        aria-pressed={selected} onClick={() => select(selected ? null : name)}>
        <b>{name}</b>
        {category.example && <img src={category.example.i} width="420" height="420" alt=""/>}
        <span className="big"><strong>{name}</strong><span>{category.description}</span>
          <em>{category.count} emotes</em></span>
      </button>;
    })}
  </div>;
}

function Spectrum({current, select}) {
  return <nav className="spec" aria-label="Emoções">
    <button className={'pill' + (!current ? ' on' : '')} aria-pressed={!current}
      onClick={() => select(null)}>Todas <span>{emotes.length}</span></button>
    {categories.map(([name, color]) => <button key={name}
      className={'pill' + (current === name ? ' on' : '')} style={{'--c': color}}
      aria-pressed={current === name} onClick={() => select(current === name ? null : name)}>
      <i aria-hidden="true"/>{name}<span>{categoryByName.get(name).count}</span>
    </button>)}
  </nav>;
}

function Card({item, saved, toggle, open, copy, showCategory}) {
  const category = categoryByName.get(item.c);
  return <article className="card" style={{'--c': category.color}}>
    <button className="fig" onClick={() => open(item)} aria-label={'Ver detalhes de ' + item.n}>
      <img src={item.i} width="420" height="420" loading="lazy" decoding="async" alt={'Pose ' + item.n}/>
    </button>
    <button className="heart" aria-pressed={saved}
      aria-label={(saved ? 'Remover' : 'Salvar') + ' ' + item.n + ' nos salvos locais da prévia'}
      onClick={() => toggle(item.id)}>{saved ? '♥' : '♡'}</button>
    <div className="meta">
      {showCategory && <span className="tag"><i aria-hidden="true"/>{item.c}</span>}
      <h3>{item.n}</h3><p>{item.d}</p>
      <button className="copy" onClick={() => copy(item.id)}>Copiar ID <span>{item.id}</span></button>
    </div>
  </article>;
}

function Detail({item, close, copy, saved, toggle, message}) {
  const dialogRef = useRef(null);
  const category = categoryByName.get(item.c);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({preventScroll: true});
      } else document.getElementById('catalog')?.focus({preventScroll: true});
    };
  }, []);

  function closeOnBackdrop(event) {
    if (event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) close();
  }

  return <dialog className="dlg" ref={dialogRef} aria-labelledby="detail-title"
    aria-describedby="detail-description" style={{'--c': category.color}}
    onCancel={event => { event.preventDefault(); close(); }} onClick={closeOnBackdrop}>
    <div className="detail-layout">
      <div className="dfig"><img src={item.i} width="420" height="420" alt={'Pose ' + item.n}/></div>
      <div className="dinfo">
        <button className="x" onClick={close} aria-label="Fechar detalhes" autoFocus>×</button>
        <span className="tag"><i aria-hidden="true"/>{item.c}</span>
        <h2 id="detail-title">{item.n}</h2><p id="detail-description">{item.d}</p>
        <div className="tags">{item.t.map(tag => <span key={tag}>{tag}</span>)}</div>
        <button className="copy" onClick={() => copy(item.id)}>Copiar ID <span>{item.id}</span></button>
        <p className="copy-status" role="status">{message}</p>
        <div className="row">
          <button className="btn" aria-pressed={saved} onClick={() => toggle(item.id)}>
            {saved ? '♥ Salvo nesta prévia' : '♡ Salvar nesta prévia'}
          </button>
          <a className="btn ghost" href={item.u} target="_blank" rel="noopener noreferrer">Ver no Roblox</a>
        </div>
      </div>
    </div>
  </dialog>;
}

export default function App() {
  const [current, setCurrent] = useState(null);
  const [query, setQuery] = useState('');
  const [saved, setSaved] = useState(readSaved);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [onlySaved, setOnlySaved] = useState(false);
  const [selected, setSelected] = useState(null);
  const [shown, setShown] = useState(26);
  const [message, copy] = useCopy();
  const searchRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem(savedKey, JSON.stringify({version: 1, ids: [...saved]}));
      setStorageUnavailable(false);
    } catch { setStorageUnavailable(true); }
  }, [saved]);

  useEffect(() => {
    function focusSearch(event) {
      const element = document.activeElement;
      const editing = element instanceof HTMLElement &&
        (element.matches('input, textarea, select') || element.isContentEditable);
      if (event.key === '/' && !editing && !document.querySelector('dialog[open]') &&
          !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  const filtered = useMemo(() => {
    const search = normalize(query.trim());
    return searchableEmotes.filter(({item, text}) =>
      (!current || item.c === current) && (!onlySaved || saved.has(item.id)) &&
      (!search || text.includes(search))).map(({item}) => item);
  }, [current, query, onlySaved, saved]);
  const unfiltered = !current && !query.trim() && !onlySaved;
  const visible = unfiltered ? filtered.slice(0, shown) : filtered;
  const currentCategory = current ? categoryByName.get(current) : null;

  function toggle(id) {
    setSaved(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function selectCategory(category) {
    setCurrent(category);
    setShown(26);
  }

  return <>
    <a className="skip-link" href="#catalog">Ir para os emotes</a>
    <div className="wrap">
      <header>
        <a className="logo" href="https://fernandesxz011.github.io/emote-club/" aria-label="Emote Club, catálogo principal">emote club</a>
        <label className="search"><span aria-hidden="true">⌕</span>
          <input ref={searchRef} id="q" type="search" value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Busque por nome, emoção ou palavra-chave" aria-label="Buscar emotes"/>
          <kbd aria-hidden="true">/</kbd>
        </label>
        <div className="header-actions">
          <a className="btn" href="https://fernandesxz011.github.io/emote-club/">Adicionar no catálogo</a>
          <a className="btn ghost" href="https://fernandesxz011.github.io/emote-club/">Entrar no catálogo</a>
        </div>
      </header>
      <p className="preview-note">Prévia do novo visual. Login e cadastro de emotes abrem o catálogo principal.
        {' '}{storageUnavailable ? 'O navegador não permitiu guardar os salvos; eles duram apenas nesta sessão.' :
          'Os salvos desta prévia ficam só neste navegador e não se sincronizam com sua conta.'}</p>
      <div className="intro"><h1>Toda cena tem uma reação.</h1>
        <p>Escolha uma emoção para ver as poses. Copie o ID e leve para o seu take.</p></div>
      <Lineup current={current} select={selectCategory}/>
    </div>
    <div className="wrap layout">
      <aside className="side"><Spectrum current={current} select={selectCategory}/></aside>
      <main id="catalog" tabIndex="-1">
        {currentCategory ? <section className="banner" style={{'--c': currentCategory.color}} aria-labelledby="category-title">
          <div><h2 id="category-title">{current}</h2><p>{currentCategory.description}</p>
            <div className="tags">{currentCategory.tags.map(tag => <span key={tag}>{tag}</span>)}</div></div>
          {currentCategory.example && <img src={currentCategory.example.i} width="420" height="420" alt=""/>}
          <strong aria-live="polite">{filtered.length}<small>emotes</small></strong>
        </section> : <div className="bar"><h2>{onlySaved ? 'Meus salvos locais' : 'Todas as emoções'}</h2>
          <span className="n" role="status">{filtered.length} emotes</span></div>}
        <div className="bar2"><button className={'chip' + (onlySaved ? ' on' : '')}
          aria-pressed={onlySaved} onClick={() => setOnlySaved(previous => !previous)}>♥ Salvos nesta prévia {saved.size}</button></div>
        <div className="grid">{visible.map(item => <Card key={item.id} item={item}
          saved={saved.has(item.id)} toggle={toggle} open={setSelected} copy={copy} showCategory={!current}/>)}</div>
        {unfiltered && filtered.length > shown && <button className="btn more"
          onClick={() => setShown(previous => previous + 52)}>Mostrar mais emotes</button>}
        {!filtered.length && <p className="empty" role="status">Nenhum emote para essa busca.
          Tente outra palavra ou escolha uma emoção acima.</p>}
        <footer>Emote Club · catálogo de emotes Roblox conferido pela equipe.</footer>
      </main>
    </div>
    {selected && <Detail item={selected} close={() => setSelected(null)} copy={copy}
      saved={saved.has(selected.id)} toggle={toggle} message={message}/>}
    <div className={'toast' + (message ? ' visible' : '')} role="status" aria-live="polite">{message}</div>
  </>;
}
