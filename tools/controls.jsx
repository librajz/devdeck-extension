import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import * as Select from '@radix-ui/react-select';
import './speed.jsx';

const mounted=new Map();
// Make Home/End focus synchronous so that an immediate Enter selects the new item.
function moveToEdge(event) {
  if (event.key!=='Home' && event.key!=='End') return;
  const items=event.currentTarget.querySelectorAll('[role=option]:not([data-disabled])');
  const item=items[event.key==='Home'?0:items.length-1];
  if (!item) return;
  event.preventDefault();
  item.focus({preventScroll:true});
  item.scrollIntoView({block:'nearest'});
}
function changed(host,value) {
  host.dispatchEvent(new CustomEvent('pick',{bubbles:true,detail:{name:host.dataset.name,value}}));
}
function ZonePicker({host}) {
  const {title,name,initial,empty,placeholder}=host.dataset;
  const [value,setValue]=React.useState(initial);
  const [query,setQuery]=React.useState(null);
  const [index,setIndex]=React.useState(0);
  const [above,setAbove]=React.useState(false);
  const input=React.useRef(null);
  const list=React.useRef(null);
  const items=React.useMemo(()=>{
    const q=query?.trim().toLowerCase().replaceAll(' ','_');
    return !q?GPTools.zones:GPTools.zones.filter(z=>z.toLowerCase().includes(q));
  },[query]);
  function edit(text) {
    const rect=input.current.getBoundingClientRect();
    const parent=host.closest('.tool-body').getBoundingClientRect();
    setAbove(parent.bottom-rect.bottom<224 && rect.top-parent.top>parent.bottom-rect.bottom);
    setIndex(text?0:GPTools.zones.indexOf(value));
    setQuery(text);
  }
  function choose(zone) {
    setQuery(null);
    setValue(zone);
    changed(host,zone);
  }
  function key(e) {
    if (e.nativeEvent.isComposing) return;
    if (e.key==='Escape' && query!==null) {
      e.preventDefault();e.stopPropagation();setQuery(null);
    }
    if (e.key==='Enter' && query!==null && items[index]) {
      e.preventDefault();choose(items[index]);
    }
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault();
      if (query===null) return edit('');
      setIndex(Math.max(0,Math.min(items.length-1,index+(e.key==='ArrowDown'?1:-1))));
    }
  }
  React.useLayoutEffect(()=>{
    list.current?.children[index]?.scrollIntoView({block:'nearest'});
  },[query,index]);
  return <>
    <label htmlFor={name}>{title}</label>
    <div className="zone-field">
      <input id={name} ref={input} value={query??value} onFocus={()=>edit('')} onClick={()=>query===null && edit('')}
        onChange={e=>edit(e.target.value)} onBlur={()=>setQuery(null)} onKeyDown={key} autoComplete="off"
        role="combobox" aria-expanded={query!==null} aria-controls={name+'-list'} aria-autocomplete="list"
        aria-activedescendant={query!==null && items[index]?name+'-'+index:undefined} placeholder={placeholder}/>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path stroke="currentColor" strokeWidth="1.5" d="m3 6 5 5 5-5"/></svg>
      {query!==null && <div role="listbox" ref={list} id={name+'-list'} className={'zone-list'+(above?' above':'')}>
        {!items.length && <div className="picker-option">{empty}</div>}
        {items.map((z,i)=><div key={z} role="option" id={name+'-'+i} className="picker-option" aria-selected={value===z}
          data-highlighted={i===index?'':undefined} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(z)}>{z}</div>)}
      </div>}
    </div>
  </>;
}
function Picker({host,disabled}) {
  const {title,name,options,initial}=host.dataset;
  const [value,setValue]=React.useState(initial);
  const [open,setOpen]=React.useState(false);
  const items=React.useMemo(()=>JSON.parse(options),[options]);
  return <>
    <span id={'caption-'+name}>{title}</span>
    <input type="hidden" name={name} value={value} form="editor"/>
    <Select.Root value={value} onValueChange={v=>{setValue(v);changed(host,v);}} open={open && !disabled}
      onOpenChange={setOpen} disabled={disabled}>
      <Select.Trigger className="picker-trigger" aria-labelledby={'caption-'+name+' value-'+name}>
        <span id={'value-'+name}><Select.Value/></span>
        <Select.Icon asChild><svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" d="m3 6 5 5 5-5"/>
        </svg></Select.Icon>
      </Select.Trigger>
      <Select.Portal container={host.closest('dialog')}>
        <Select.Content position="popper" className="picker-popup" sideOffset={5} collisionPadding={12} onKeyDown={moveToEdge}
          onEscapeKeyDown={e=>e.stopPropagation()}>
          <Select.Viewport className="picker-scroll">
            {items.map(([id,text])=><Select.Item key={id} value={id} className="picker-option">
              <Select.ItemText>{text}</Select.ItemText>
              <Select.ItemIndicator aria-hidden="true">✓</Select.ItemIndicator>
            </Select.Item>)}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  </>;
}

function disable(host,disabled) {
  const root=mounted.get(host);
  if (root) flushSync(()=>root.render(host.classList.contains('zone-picker')?<ZonePicker host={host}/>:<Picker host={host} disabled={disabled}/>));
}
function mount(dialog) {
  for (const host of dialog.querySelectorAll('.picker')) {
    if (mounted.has(host)) continue;
    mounted.set(host,createRoot(host));
    disable(host,false);
  }
}
function clear(scope) {
  for (const [host,root] of mounted) {
    if (scope && !scope.contains(host)) continue;
    root.unmount();
    mounted.delete(host);
  }
}
globalThis.GPPicker={mount,disable,clear};
