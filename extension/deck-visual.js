'use strict';

// Shared by the two editors. Keep preview assets off the normal new-tab path.
globalThis.GPDeckVisual=(()=>{
  const css=document.createElement('link');
  css.rel='stylesheet';
  css.href=new URL('deck.css',document.currentScript?.src||document.URL).href;
  document.head.append(css);
  const {icon,esc}=Graphic;
  const {rows,definition,isFeed,isGroup}=GPWorkspace;
  function glyph(id){
    const symbol=isFeed(id)?'globe':definition(id).icon;
    return '<i class="deck-glyph" data-tone="'+(isFeed(id)?'feed':isGroup(id)?'group':id)+'">'+icon(symbol,15)+'</i>';
  }
  function preview(layout,label,selected){
    const edit=selected!==undefined;
    const tag=edit?'button':'div';
    return '<div class="deck-map">'+rows(layout).map(row=>'<div class="deck-line">'+row.map(item=>{
      const {id}=item,title=esc(item.title||label(id));
      const attrs=edit?' type="button" data-edit="select" data-id="'+id+'" aria-pressed="'+(selected===id)+'"':'';
      return '<'+tag+' class="deck-cell"'+attrs+' title="'+title+'">'+glyph(id)+'<span>'+title+'</span>'+
        '<i class="deck-bars"><i></i><i></i></i></'+tag+'>';
    }).join('')+'</div>').join('')+'</div>';
  }
  return {glyph,preview};
})();
