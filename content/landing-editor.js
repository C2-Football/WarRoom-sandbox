/* ===== inline copy editor — click text to edit it, auto-saves on your device, one-click download ===== */
(function(){
  // Only stable copy can be edited. Never store calculator markup or billing controls.
  var EXCL='#editbar,script,style,svg,noscript,.preview,#comparison,#demo,.switch,.price,.close',
      CARDSEL='.tier';
  function ownText(el){var t='';for(var n=el.firstChild;n;n=n.nextSibling){if(n.nodeType===3)t+=n.nodeValue;}return t;}
  function nodes(root){root=root||document;var out=[];(function visit(el){
      if(el.nodeType!==1||(el.matches&&el.matches(EXCL)))return;
      if(!(el.matches&&el.matches(CARDSEL))&&ownText(el).trim()!==''){out.push(el);return;} /* this element owns a run of text → a field */
      for(var c=el.firstElementChild;c;c=c.nextElementSibling){if(c.textContent&&c.textContent.trim())visit(c);} /* else descend into its text-bearing children */
    })(root.body||root);return out;}
  function cardNodes(root){root=root||document;return Array.prototype.filter.call(root.querySelectorAll(CARDSEL),function(el){return !el.closest(EXCL)&&!!(el.textContent&&el.textContent.trim());});}
  function units(root){return nodes(root).concat(cardNodes(root));}
  /* ===== CONTENT-anchored keys — the no-more-scrambling fix =====
     key = section id + tag + hash of the element's ORIGINAL text. Moving an element keeps its key, so an
     edit follows its text wherever it lands; rewriting an element's text just orphans the edit (it stops
     applying — it can never mis-apply onto a DIFFERENT element, which is exactly what scrambled before). */
  function sect(el){var s=el.closest('[id]');return s?s.id:(el.closest('footer')?'foot':el.closest('header')?'top':'hero');}
  function hashStr(s){var h=5381,i=s.length;while(i)h=(h*33)^s.charCodeAt(--i);return (h>>>0).toString(36);}
  function computeKey(el){return sect(el)+'|'+el.tagName+'|'+hashStr((el.textContent||'').replace(/\s+/g,' ').trim().slice(0,90));}
  function keyOf(el){return el._ek||(el._ek=computeKey(el));}
  var KEY='dhq-edits-v2';
  function load(){try{return JSON.parse(localStorage.getItem(KEY)||'{}');}catch(e){return{};}}
  function save(o){try{localStorage.setItem(KEY,JSON.stringify(o));}catch(e){}}
  function norm(v){return v==null?null:(typeof v==='string'?{h:v}:v);}
  var willEdit = location.hash === '#edit';
  var fields=nodes(),cards=cardNodes(),live=fields.concat(cards),liveSet=new Set(live),textSet=new Set(fields);
  live.forEach(function(el){el._ek=computeKey(el);}); /* capture keys NOW, from the file's text, BEFORE any edit is applied */
  /* apply this device's saved edits (text, alignment, size, position, deletions) on every load */
  (function(){var s=load();live.forEach(function(el){var v=norm(s[el._ek]);if(!v)return;
    if(v.h!=null&&v.h!==el.innerHTML)el.innerHTML=v.h;
    if(v.a)el.style.textAlign=v.a;
    if(v.s)el.style.fontSize=v.s;
    if(v.tx||v.ty){el.dataset.tx=v.tx||0;el.dataset.ty=v.ty||0;el.style.transform='translate('+(v.tx||0)+'px,'+(v.ty||0)+'px)';}
    if(v.del){el.dataset.edDel='1';el.style.display='none';}});})();
  if(!willEdit) return; /* edits applied for this device, but no toolbar unless #edit */
  var bar=document.createElement('div');bar.id='editbar';
  bar.innerHTML='<button id="ed-toggle">✎ Edit text</button>'+
    '<button id="ed-move" hidden title="Drag boxes to reposition">✥ Move</button>'+
    '<span class="ed-fmt" hidden>'+
      '<button data-cmd="bold" title="Bold"><b>B</b></button>'+
      '<button data-cmd="italic" title="Italic"><i>I</i></button>'+
      '<button data-cmd="underline" title="Underline"><span style="text-decoration:underline">U</span></button>'+
      '<button data-act="gold" title="Gold accent"><b>A</b></button>'+
      '<button data-cmd="removeFormat" title="Clear formatting">Tx</button>'+
      '<button data-size="down" title="Smaller text">A−</button>'+
      '<button data-size="up" title="Bigger text">A+</button>'+
      '<button data-align="left" title="Align left">L</button>'+
      '<button data-align="center" title="Center">C</button>'+
      '<button data-align="right" title="Align right">R</button>'+
      '<button data-act="card" title="Select the whole card (to move or delete it)">◰</button>'+
      '<button data-act="del" title="Delete this text / card">🗑</button>'+
    '</span>'+
    '<button id="ed-dl" hidden>⬇ Download</button>'+
    '<button id="ed-reset" hidden>↺ Reset</button>'+
    '<span id="ed-hint" hidden>Click any text to edit · ⬇ Download to save changes into the file</span>';
  document.body.appendChild(bar);
  var editing=false,current=null,fmt=bar.querySelector('.ed-fmt');
  function delEls(){return live.filter(function(el){return el.dataset.edDel==='1';});}
  function setEditing(on){
    if(!on&&moving)setMoving(false);
    editing=on;document.body.classList.toggle('editing',on);
    live.forEach(function(el){
      if(textSet.has(el)){if(on){el.setAttribute('contenteditable','true');el.classList.add('ed-box');}else{el.removeAttribute('contenteditable');el.classList.remove('ed-box');}}
      else{if(on)el.classList.add('ed-card');else{el.classList.remove('ed-card');el.classList.remove('ed-sel');}}});
    /* show deleted elements (struck-through) while editing so they can be restored; hide them when live */
    delEls().forEach(function(el){if(on){el.style.display='';el.classList.add('ed-del');}else{el.style.display='none';el.classList.remove('ed-del');}});
    document.getElementById('ed-toggle').textContent=on?'✓ Done':'✎ Edit text';
    moveBtn.hidden=!on;
    fmt.hidden=!on;['ed-dl','ed-reset','ed-hint'].forEach(function(id){document.getElementById(id).hidden=!on;});
    if(!on){current=null;selEl=null;}
  }
  /* ----- move mode: drag any text box to a new spot (stored as a px offset) ----- */
  var moving=false,drag=null,moveBtn=bar.querySelector('#ed-move');
  function setMoving(on){moving=on;document.body.classList.toggle('moving',on);
    textSet.forEach(function(el){if(on)el.removeAttribute('contenteditable');else if(editing)el.setAttribute('contenteditable','true');});
    moveBtn.textContent=on?'✥ Moving…':'✥ Move';moveBtn.classList.toggle('on',on);fmt.hidden=on||!editing;
    document.getElementById('ed-hint').textContent=on?'Drag any box to reposition · tap Move again to edit text':'Click any text to edit · ⬇ Download to save changes into the file';}
  moveBtn.addEventListener('click',function(){setMoving(!moving);});
  function boxUnder(t){for(var n=t;n&&n!==document.body;n=n.parentNode){if(liveSet.has(n))return n;}return null;}
  document.addEventListener('pointerdown',function(e){if(!moving)return;var box=boxUnder(e.target);if(!box)return;e.preventDefault();
    drag={box:box,x0:e.clientX,y0:e.clientY,tx:parseFloat(box.dataset.tx||0),ty:parseFloat(box.dataset.ty||0)};
    try{box.setPointerCapture(e.pointerId);}catch(_){}box.style.transition='none';},true);
  document.addEventListener('pointermove',function(e){if(!drag)return;e.preventDefault();
    var nx=Math.round(drag.tx+(e.clientX-drag.x0)),ny=Math.round(drag.ty+(e.clientY-drag.y0));
    drag.box.dataset.tx=nx;drag.box.dataset.ty=ny;drag.box.style.transform='translate('+nx+'px,'+ny+'px)';},true);
  function endDrag(){if(!drag)return;drag.box.style.transition='';persist(drag.box);drag=null;}
  document.addEventListener('pointerup',endDrag,true);document.addEventListener('pointercancel',endDrag,true);
  function persist(el){if(!liveSet.has(el))return;var o=load();
    var v={h:el.innerHTML};if(el.style.textAlign)v.a=el.style.textAlign;if(el.style.fontSize)v.s=el.style.fontSize;
    var tx=parseFloat(el.dataset.tx||0),ty=parseFloat(el.dataset.ty||0);if(tx||ty){v.tx=tx;v.ty=ty;}
    if(el.dataset.edDel==='1')v.del=1;
    o[keyOf(el)]=v;save(o);}
  var selEl=null;
  function selectCard(card){if(selEl&&selEl!==card)selEl.classList.remove('ed-sel');selEl=card;card.classList.add('ed-sel');current=card;refreshState();}
  function selectEnclosingCard(){if(!current)return;var base=(liveSet.has(current)&&current.matches&&current.matches(CARDSEL))?current.parentElement:current;var card=base&&base.closest?base.closest(CARDSEL):null;while(card&&!liveSet.has(card)){card=card.parentElement&&card.parentElement.closest?card.parentElement.closest(CARDSEL):null;}if(card)selectCard(card);}
  function refreshState(){
    var isCard=!!(current&&current.matches&&current.matches(CARDSEL)),d=current&&current.dataset.edDel==='1',db=fmt.querySelector('[data-act="del"]');
    db.textContent=d?'↩':'🗑';db.title=(d?'Restore':'Delete')+(isCard?' this card':' this text');
    fmt.querySelector('[data-act="card"]').classList.toggle('on',isCard);
    ['left','center','right'].forEach(function(al){var b=fmt.querySelector('[data-align="'+al+'"]');
      b.classList.toggle('on',!!(current&&(current.style.textAlign===al||(al==='left'&&!current.style.textAlign))));});
  }
  document.getElementById('ed-toggle').addEventListener('click',function(){setEditing(!editing);});
  document.addEventListener('focusin',function(e){if(editing&&e.target&&liveSet.has(e.target)){if(selEl){selEl.classList.remove('ed-sel');selEl=null;}current=e.target;refreshState();}},true);
  document.addEventListener('input',function(e){if(editing&&liveSet.has(e.target))persist(e.target);},true);
  /* click a card's edge/padding (not its text) to select the whole card */
  document.addEventListener('click',function(e){if(!editing||moving||(e.target.closest&&e.target.closest('#editbar')))return;for(var n=e.target;n&&n!==document.body;n=n.parentNode){if(textSet.has(n))return;if(n.matches&&n.matches(CARDSEL)&&liveSet.has(n)){selectCard(n);return;}}},true);
  /* in edit mode, clicking an editable link/button edits it instead of navigating or scrolling */
  document.addEventListener('click',function(e){if(!editing)return;var t=e.target.closest&&e.target.closest('a[href],button,.btn');if(t&&!t.closest('#editbar')&&(liveSet.has(t)||t.closest('[contenteditable="true"]'))){e.preventDefault();e.stopPropagation();}},true);
  /* act on pointerdown so the editable keeps focus + selection (works on touch and mouse) */
  fmt.addEventListener('pointerdown',function(e){var b=e.target.closest('button');if(!b)return;e.preventDefault();
    if(b.dataset.cmd){document.execCommand(b.dataset.cmd,false,null);if(current)persist(current);}
    else if(b.dataset.act==='gold'){document.execCommand('foreColor',false,'#E8B23A');if(current)persist(current);}
    else if(b.dataset.size){if(current){var cs=parseFloat(getComputedStyle(current).fontSize)||16;var nv=Math.max(10,Math.min(200,Math.round(b.dataset.size==='up'?cs*1.08:cs/1.08)));current.style.fontSize=nv+'px';persist(current);}}
    else if(b.dataset.align){if(current){current.style.textAlign=b.dataset.align;persist(current);refreshState();}}
    else if(b.dataset.act==='card'){selectEnclosingCard();}
    else if(b.dataset.act==='del'){if(current){if(current.dataset.edDel==='1'){delete current.dataset.edDel;current.classList.remove('ed-del');}else{current.dataset.edDel='1';current.classList.add('ed-del');}persist(current);refreshState();}}
  });
  document.getElementById('ed-reset').addEventListener('click',function(){if(confirm('Reset all your text edits on this device?')){localStorage.removeItem(KEY);location.reload();}});
  document.getElementById('ed-dl').addEventListener('click',function(){
    fetch(location.href).then(function(r){return r.text();}).then(function(src){
      var doc=new window.DOMParser().parseFromString(src,'text/html');var o=load();var dn=units(doc);
      dn.forEach(function(el){var v=norm(o[keyOf(el)]);if(!v)return;if(v.del){el.remove();return;}if(v.h!=null)el.innerHTML=v.h;if(v.a)el.style.textAlign=v.a;if(v.s)el.style.fontSize=v.s;if(v.tx||v.ty)el.style.transform='translate('+(v.tx||0)+'px,'+(v.ty||0)+'px)';});
      var html='<!DOCTYPE html>\n'+doc.documentElement.outerHTML;
      var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html'}));a.download='landing.html';a.click();
    }).catch(function(){alert('Download needs the page opened through the local server (http://...), not the file opened directly.');});
  });
})();
