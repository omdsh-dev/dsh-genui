import { describe,expect,it } from 'vitest'
import { GENUI_NATIVE_TYPES } from '../src/client/genui-runtime/schema.ts'
import { compileDshGo,dualNativeFence,fitsNativeView } from '../src/plugin/dsh-go-compiler.ts'
import type { GenuiSpec } from '../src/client/spec.ts'

/**
 * `choices` is a decision list whose rows carry their own cost. It reached the
 * native compiler's `default` branch, so every dsh-go surface answered with a
 * bare `原生界面暂不支持：choices`. A card carrying one also stayed unprojected
 * in the reply body — the App then marked it 「这部分 · 在网页版查看」 and its
 * options could not be tapped at all.
 */

/** Component types the native compiler deliberately does not draw, with why. */
const NOT_NATIVE: Readonly<Record<string,string>> = {
  // Free-text entry: the native protocol does not collect it.
  input: 'free text entry', textarea: 'free text entry', editor: 'free text entry',
  slider: 'continuous value control', 'segmented-control': 'single-choice form control', 'date-picker': 'date input',
  // Drawing engines with no native equivalent.
  echart: 'chart engine', mermaid: 'diagram engine', svg: 'vector engine', plot: 'plot engine',
  diagram: 'diagram engine', map: 'map engine', scene3d: '3D engine', gantt: 'schedule engine',
  schedule: 'schedule engine',
  // Media the App only shows as embedded images.
  audio: 'media playback', video: 'media playback',
  // Web-only presentational containers. `compare` here is the before/after
  // image pair; the native `compare` is a title/rows comparison, not this node.
  carousel: 'web-only container', popover: 'web-only container', compare: 'before/after image pair',
  blocks: 'web-only layout', diff: 'code diff', 'entity-card': 'web-only card', 'file-tree': 'web-only tree',
}

const find = (view: unknown,type: string): Record<string,unknown> | undefined => {
  if (Array.isArray(view)) return view.map(v => find(v,type)).find(Boolean)
  if (typeof view !== 'object' || view === null) return undefined
  const node = view as Record<string,unknown>
  if (node.type === type) return node
  return find(node.children ?? node.items,type)
}

describe('native choices',() => {
  it('keeps the reported decision list usable instead of a bare type name',() => {
    const spec: GenuiSpec = {items:[{type:'choices',title:'先做哪个？',items:[{label:'A'},{label:'B'}]}]}
    const compiled = compileDshGo(spec,'panel')
    expect(compiled.issues).toEqual([])
    expect(JSON.stringify(compiled.view)).not.toContain('原生界面暂不支持')
    // Single mode omits `multi` entirely: the App reads its absence as single.
    expect(find(compiled.view,'options')).toEqual({type:'options',id:expect.any(String),options:[{label:'A',value:'A'},{label:'B',value:'B'}],selected:[]})
    expect(fitsNativeView(compiled.view,'panel')).toBe(true)
  })

  it('names an unmapped component and where it works, never a bare identifier',() => {
    const spec: GenuiSpec = {items:[{type:'scene3d',meshes:[{shape:'box'}]}]}
    const text = JSON.stringify(compileDshGo(spec,'panel').view)
    expect(text).toContain('scene3d')
    expect(text).not.toMatch(/暂不支持：[a-z-]+"/u)
    expect(text).toContain('网页版')
  })

  it('keeps each option cost visible above the control',() => {
    const spec: GenuiSpec = {items:[{type:'choices',title:'Pick',items:[
      {label:'A',hint:'便宜',meta:'RM1800',recommended:true},
      {label:'B',reason:'已满',disabled:true},
    ]}]}
    const list = find(compileDshGo(spec,'panel').view,'list') as {items:{title:string;subtitle?:string;trailing?:string;tone?:string}[]}
    expect(list.items[0]).toEqual({title:'A · 推荐',subtitle:'便宜',trailing:'RM1800'})
    // A disabled row stays readable with its reason, and is not offered.
    expect(list.items[1]).toEqual({title:'B',tone:'warn',subtitle:'已满'})
    expect(find(compileDshGo(spec,'panel').view,'options')).toMatchObject({options:[{label:'A',value:'A'}]})
  })

  it('offers enabled labels only, because the native control has no disabled state',() => {
    const spec: GenuiSpec = {items:[{type:'choices',items:[{label:'A',disabled:true},{label:'B'}]}]}
    expect(find(compileDshGo(spec,'panel').view,'options')).toMatchObject({options:[{label:'B',value:'B'}]})
    // Nothing selectable is left: say so rather than render an empty control.
    const none = compileDshGo({items:[{type:'choices',items:[{label:'A',disabled:true}]}]},'panel')
    expect(find(none.view,'options')).toBeUndefined()
    expect(JSON.stringify(none.view)).toContain('没有可选项')
  })

  it('sends a panel selection to the model only through the explicit submit step',() => {
    const spec: GenuiSpec = {items:[{type:'choices',title:'Pick',items:[{label:'A'},{label:'B'}]}]}
    // Web keeps an ungrouped list local until `submit` fires `action`, so the
    // native control registers no model action on its own: one entry, no kind.
    expect([...compileDshGo(spec,'panel').actions.values()].map(a => a.kind)).toEqual([undefined])
    const sending: GenuiSpec = {items:[{type:'choices',title:'Pick',submit:'提交',action:'pick',items:[{label:'A'}]}]}
    expect([...compileDshGo(sending,'panel').actions.values()].map(a => a.kind).sort()).toEqual(['choices-submit',undefined].sort())
    expect(find(compileDshGo(sending,'panel').view,'actions')).toMatchObject({items:[{label:'提交'}]})
  })

  it('leaves grouped answers to the shared submission control', () => {
    const spec: GenuiSpec = {items:[{type:'choices',group:'q',submit:'Send',action:'pick',items:[{label:'A'}]}]}
    const compiled = compileDshGo(spec,'panel')
    expect(find(compiled.view, 'actions')).toBeUndefined()
    expect([...compiled.actions.values()].map(a => a.kind)).toEqual([undefined])
  })

  it('keeps row numbers and totals in a reply without consuming a node per row', () => {
    const spec: GenuiSpec = {items:[
      {type:'table',columns:['#','Count'],types:['index','num'],total:true,rows:Array.from({length:20},() => ['',2])},
      {type:'choices',items:[{label:'A'},{label:'B'}]},
    ]}
    const reply = dualNativeFence(spec)
    expect(reply).not.toBeNull()
    expect(JSON.stringify(reply)).toContain('20 · 2')
    expect(JSON.stringify(reply)).toContain('合计 · 40')
    expect(JSON.stringify(reply)).toContain('作为回复')
    expect(find(reply?.children,'options')).toBeDefined()
  })

  it('states the multi cap instead of silently dropping an extra pick',() => {
    const capped: GenuiSpec = {items:[{type:'choices',mode:'multi',max:2,items:[{label:'A'},{label:'B'},{label:'C'}]}]}
    expect(JSON.stringify(compileDshGo(capped,'panel').view)).toContain('最多选 2 项。')
    expect(find(compileDshGo(capped,'panel').view,'options')).toMatchObject({multi:true})
  })

  it('reads a grouped single answer the way the submission registry does',() => {
    // A grouped list with an `answer` is graded as one answer, never multi, so
    // the native control must omit `multi` and write a single label.
    const spec: GenuiSpec = {items:[{type:'choices',group:'q',mode:'multi',answer:'A',items:[{label:'A'},{label:'B'}]},{type:'submit',label:'Grade',groups:['q']}]}
    const control = find(compileDshGo(spec,'panel').view,'options')
    expect(control).not.toHaveProperty('multi')
    expect(control).toMatchObject({options:[{label:'A',value:'A'},{label:'B',value:'B'}]})
  })

  it('offers the pick inline in a reply, which is the App model-card channel',() => {
    // The App reports one visible choice as a `[dsh-ui reply]`; that visible
    // pick IS the inline selection, so a single-answer list must project into
    // the fence. Otherwise the whole card stays 「这部分 · 在网页版查看」.
    const spec: GenuiSpec = {items:[{type:'choices',title:'Pick',submit:'发送',action:'pick',items:[{label:'A',hint:'cheap'},{label:'B'}]}]}
    const compiled = compileDshGo(spec,'fence')
    expect(compiled.issues).toEqual([])
    expect(find(compiled.view,'options')).toMatchObject({options:[{label:'A',value:'A'},{label:'B',value:'B'}]})
    // The fence settles on that one reply, so it carries no submit button.
    expect(find(compiled.view,'actions')).toBeUndefined()
    expect(dualNativeFence(spec)).not.toBeNull()
    // The model card has no `list`: each row's cost folds into one line.
    expect(JSON.stringify(compiled.view)).toContain('A · cheap')
  })

  it('keeps a real card projectable when it also carries a table',() => {
    // A `table` used to make the whole fence panel-only, so a card with a table
    // and a decision list could not project at all and its options were inert.
    const spec: GenuiSpec = {items:[
      {type:'table',columns:['查询类型','命中源'],rows:[['中文资讯','新华网'],['英文技术','openai.com']]},
      {type:'choices',title:'下一步',prompt:'接到哪里？',items:[{label:'A',hint:'cheap'},{label:'B',disabled:true,reason:'已满'}]},
    ]}
    const compiled = compileDshGo(spec,'fence')
    expect(compiled.issues).toEqual([])
    expect(dualNativeFence(spec)).not.toBeNull()
    expect(find(compiled.view,'options')).toMatchObject({options:[{label:'A',value:'A'}]})
    // The table stays readable as lines instead of disappearing.
    expect(JSON.stringify(compiled.view)).toContain('中文资讯 · 新华网')
    // A disabled row keeps its reason and is not offered.
    expect(JSON.stringify(compiled.view)).toContain('已满')
  })

  it('points at the panel where a one-reply card cannot carry the interaction',() => {
    const tool: GenuiSpec = {items:[{type:'choices',items:[{label:'A'},{label:'B'}]}]}
    const toolCompiled = compileDshGo(tool,'tool')
    expect(toolCompiled.issues).toEqual([])
    expect(toolCompiled.hasEffectiveContent).toBe(false)
    expect(toolCompiled.degradations).toContainEqual(expect.objectContaining({kind:'unsupported',reason:'panel_only',blocking:false}))
    expect(JSON.stringify(toolCompiled.view)).toContain('原生面板')
    // A multi or grouped list still needs panel state, so the card carries no
    // control — only a readable pointer, so its siblings survive.
    for (const spec of [
      {items:[{type:'choices' as const,mode:'multi' as const,items:[{label:'A'},{label:'B'}]}]},
      {items:[{type:'choices' as const,group:'q',items:[{label:'A'},{label:'B'}]}]},
    ]) {
      const compiled = compileDshGo(spec,'fence')
      expect(compiled.issues).toEqual([])
      expect(find(compiled.view,'options')).toBeUndefined()
      expect(JSON.stringify(compiled.view)).toContain('原生面板')
    }
  })
})

describe('native coverage stays deliberate',() => {
  it('accounts for every web component in the native compiler',() => {
    const source = require('node:fs').readFileSync('src/plugin/dsh-go-compiler.ts','utf8') as string
    const cases = new Set([...source.matchAll(/case '([a-z][\w-]*)':/gu)].map(m => m[1]!))
    const unmapped = [...GENUI_NATIVE_TYPES].filter(type => !cases.has(type))
    // Adding a web component must come with a decision here: either a native
    // case, or an entry in NOT_NATIVE saying why it is web-only.
    expect(unmapped.filter(type => !(type in NOT_NATIVE))).toEqual([])
    // And a stale entry must not survive: every reason names a real component.
    expect(Object.keys(NOT_NATIVE).filter(type => !GENUI_NATIVE_TYPES.has(type))).toEqual([])
  })
})

describe('every web component keeps a reply card projectable',() => {
  /** Minimal valid instance per component type; extend when a type is added. */
  const fixtures: Record<string,Record<string,unknown>> = {
    arrow:{type:'arrow',dir:'down',label:'next'}, accordion:{type:'accordion',items:[{title:'A',items:[{type:'text',content:'x'}]}]},
    audio:{type:'audio',src:'https://example.com/a.mp3',alt:'a'}, avatar:{type:'avatar',name:'Ada'}, badge:{type:'badge',label:'OK'},
    blocks:{type:'blocks',rows:[{label:'r',cells:['0','1']}],caption:'c'}, breadcrumb:{type:'breadcrumb',items:['a','b']},
    button:{type:'button',label:'Go',action:'go'}, callout:{type:'callout',content:'note',tone:'info'},
    card:{type:'card',title:'C',items:[{type:'text',content:'x'}]},
    carousel:{type:'carousel',title:'G',items:[{type:'card',title:'a',items:[{type:'text',content:'x'}]}]},
    chart:{type:'chart',kind:'bars',data:[{label:'a',value:1}]}, checkbox:{type:'checkbox',label:'A'},
    choices:{type:'choices',title:'Pick',items:[{label:'A'},{label:'B'}]}, code:{type:'code',lang:'ts',code:'const a = 1'},
    col:{type:'col',items:[{type:'text',content:'x'}]},
    compare:{type:'compare',before:{src:'https://example.com/a.png'},after:{src:'https://example.com/b.png'}},
    copy:{type:'copy',label:'Copy',text:'payload'}, 'date-picker':{type:'date-picker',label:'Date',id:'d'},
    diagram:{type:'diagram',nodes:[{id:'a',label:'A'}],edges:[]}, diff:{type:'diff',diffs:[{path:'a.ts',oldText:'a',newText:'b'}]},
    divider:{type:'divider',label:'Section'}, echart:{type:'echart',preset:'bar',data:[{label:'a',value:1}]},
    editor:{type:'editor',id:'e',value:'text'}, 'entity-card':{type:'entity-card',name:'Ada'},
    'file-tree':{type:'file-tree',items:[{name:'src',type:'dir'}]},
    gantt:{type:'gantt',rows:[{label:'t',start:'09:00',end:'10:00'}]},
    grid:{type:'grid',cols:2,items:[{type:'text',content:'x'},{type:'text',content:'y'}]},
    hero:{type:'hero',title:'Hero',subtitle:'sub',value:'1'}, icon:{type:'icon',name:'Check'},
    image:{type:'image',src:'https://example.com/a.png',alt:'a'}, 'image-group':{type:'image-group',items:[{src:'https://example.com/a.png'}]},
    qrcode:{type:'qrcode',content:'https://example.com',caption:'scan'},
    input:{type:'input',label:'Name',id:'n'}, json:{type:'json',value:{a:1}},
    keyvalue:{type:'keyvalue',pairs:[{key:'k',value:'v'}]}, link:{type:'link',label:'Docs',href:'https://example.com'},
    'linkedin-post':{type:'linkedin-post',author:{name:'Ada'},text:'hello'}, list:{type:'list',items:['a','b']},
    map:{type:'map',locations:[{id:'a',label:'A',coordinates:[12.4,41.9]}]}, mermaid:{type:'mermaid',code:'graph TD\nA-->B'},
    plot:{type:'plot',series:[{expr:'sin(x)'}]}, popover:{type:'popover',label:'L',content:'C'},
    progress:{type:'progress',label:'P',value:50}, quiz:{type:'quiz',question:'Q',options:[{label:'A',correct:true}]},
    radio:{type:'radio',label:'Q',options:['A','B']}, row:{type:'row',items:[{type:'text',content:'x'}]},
    schedule:{type:'schedule',axis:{start:'08:00',end:'18:00'},rows:[{group:'Mon',items:[{label:'c',start:'09:00',end:'10:00'}]}]},
    scene3d:{type:'scene3d',meshes:[{shape:'box'}]},
    'segmented-control':{type:'segmented-control',label:'V',options:['A','B'],value:'A',id:'s'},
    select:{type:'select',label:'S',options:['A','B']}, slider:{type:'slider',label:'N',min:0,max:10,value:5,id:'n'},
    spacer:{type:'spacer'}, stat:{type:'stat',label:'Metric',value:'1'},
    steps:{type:'steps',steps:[{title:'a'},{title:'b'}]}, submit:{type:'submit',label:'Go',action:'go'},
    svg:{type:'svg',code:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'},
    switch:{type:'switch',label:'On'}, table:{type:'table',columns:['a','b'],rows:[['1','2']]},
    tabs:{type:'tabs',tabs:[{label:'A',items:[{type:'text',content:'x'}]}]}, text:{type:'text',content:'hello'},
    textarea:{type:'textarea',label:'T',id:'t'}, timeline:{type:'timeline',items:[{title:'a',time:'1'}]},
    video:{type:'video',src:'https://example.com/a.mp4',alt:'v'}, visual:{type:'visual',html:'<b>x</b>'},
    'x-post':{type:'x-post',author:{name:'Ada'},posts:[{text:'hi'}]},
  }

  it('never lets one undrawable node cost the reader the whole card',() => {
    const missing = [...GENUI_NATIVE_TYPES].filter(type => fixtures[type] === undefined)
    expect(missing).toEqual([])
    for (const [type,node] of Object.entries(fixtures)) {
      const spec = {items:[node]} as unknown as GenuiSpec
      const compiled = compileDshGo(spec,'fence')
      // No fence node may push the whole document off the native path: the
      // App would fall back to 「这部分 · 在网页版查看」 and every sibling,
      // including a tappable control, would go dead.
      expect(compiled.issues,`${type} pushes an issue`).toEqual([])
      expect(fitsNativeView(compiled.view,'fence'),`${type} exceeds the fence budget`).toBe(true)
      for (const child of JSON.stringify(compiled.view).matchAll(/"type":"([a-zA-Z0-9]+)"/g)) {
        expect(['stack','row','text','metric','chart','compare','steps','callout','options','confirm'],`${type} emits ${child[1]}`).toContain(child[1])
      }
    }
  })
})
