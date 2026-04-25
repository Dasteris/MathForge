const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

function seededRandom(seed){
  let state = seed >>> 0
  return ()=>{
    state = (1664525 * state + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function seededMath(seed){
  const out = {}
  for(const name of Object.getOwnPropertyNames(Math)){
    out[name] = Math[name]
  }
  out.random = seededRandom(seed)
  return out
}

function loadRuntime(seed=123456789){
  const htmlPath = path.resolve(__dirname, '..', 'algebra_generator_tree_v2.html')
  const html = fs.readFileSync(htmlPath, 'utf8')
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m)=>m[1])
  const appScript = scripts.find((s)=>s.includes('const U =') && s.includes('function generateTask'))
  assert(appScript, 'Не найден основной скрипт генератора')

  const context = {
    console,
    Math:seededMath(seed),
    Date,
    setTimeout:(fn)=>{ if(typeof fn==='function') fn(); return 0 },
    clearTimeout:()=>{},
    localStorage:{ getItem:()=>null, setItem:()=>{} },
    document:{
      getElementById:()=>null,
      querySelectorAll:()=>[]
    },
    window:undefined
  }
  vm.createContext(context)
  const exportCode = `\n;globalThis.__exports={generateTask,buildSchoolCheckSpec,checkBySpec,CalcGen,LinalgGen,Solver,Templates,Print,normalizeSignArtifacts,renderSolutionSteps}`
  vm.runInContext(appScript + exportCode, context, {filename:'algebra_generator_tree_v2.html'})
  return context.__exports
}

function hasBadText(value){
  return /(NaN|undefined|Infinity)/i.test(String(value ?? ''))
}

function textOutsideMath(html){
  return String(html ?? '').replace(/\\\([\s\S]*?\\\)/g, '')
}

function hasLatexLeak(html){
  return /\\(?:frac|sqrt|lim|to|le|ge|ne|ln|log|sin|cos|tan|det|text|Rightarrow|cdot|quad)\b/.test(textOutsideMath(html))
}

function canonicalInputForSpec(spec){
  if(!spec || spec.type==='none') return ''
  if(spec.type==='number') return String(spec.value)
  if(spec.type==='text') return String(spec.value)
  if(spec.type==='halfline') return `x ${spec.sign} ${spec.value}`
  if(spec.type==='roots2') return spec.values.map(String).join('; ')
  if(spec.type==='vector') return spec.values.map(String).join('; ')
  if(spec.type==='matrix') return spec.values.map((row)=>row.join(' ')).join('; ')
  throw new Error(`Неподдержанный spec.type: ${spec.type}`)
}

const R = loadRuntime()
const SCHOOL_TEMPLATE_NAMES = [
  'equationBiquadratic',
  'equationLogSquare',
  'inequalityAbsInterval',
  'inequalityBiquadraticIntervals',
  'inequalityExpLinear',
  'systemSymmetric',
  'systemLineCircle'
]
const SCHOOL_TOPICS = ['auto', 'basic', 'radicals', 'logsExp', 'trig', 'intervals', 'systems', 'parameters', 'exam']
const CALC_TOPICS = ['auto', 'sequence', 'function', 'rational', 'equivalent', 'classic', 'infinity', 'derivative', 'onesided', 'squeeze']
const LINALG_TOPICS = ['det', 'solve', 'inverse', 'rank', 'multiply', 'combo', 'power', 'trace', 'transpose']
const LINALG_SIZES = ['2x2', '3x3', '4x4', '5x5']

function hasUglyZeroShift(value){
  return /x\+0|x-0|\(x\+0\)|\(x-0\)/.test(String(value ?? ''))
}

function assertCheckable(spec, label){
  const input = canonicalInputForSpec(spec)
  const checked = R.checkBySpec(spec, input)
  assert.equal(checked.ok, true, `checker failed for ${label}: ${checked.message}`)
}

test('solution renderer: mixed text/math lines do not leak raw latex commands', ()=>{
  const samples = [
    ['Шаг 1. \\frac{1}{n}\\to0, поэтому'],
    ['Шаг 1. Для n \\ge 1 выполняется неравенство \\ln n \\le \\sqrt{n}.'],
    ['Шаг 1. n\\to\\infty \\Rightarrow n \\text{ неограниченно возрастает}'],
    ['Шаг 1. Так как x + 6 \\ne 0, умножаем обе части уравнения на x + 6.'],
    ['Шаг 1. На отрезке [0;2\\pi] граничные углы: \\frac{\\pi}{6},\\ \\frac{5\\pi}{6}.']
  ]
  for(const lines of samples){
    const html = R.renderSolutionSteps(lines)
    assert.equal(hasLatexLeak(html), false, `latex leaked in rendered html: ${html}`)
  }
})

test('normalizer removes sign and zero artifacts', ()=>{
  const samples = [
    ['x + - 3', 'x - 3'],
    ['x - - 3', 'x + 3'],
    ['x + 0', 'x'],
    ['(t + 0)(t - 2)', '(t)(t - 2)'],
    ['x^2+0x+0', 'x^2+0x'],
    ['x + 0x', 'x + 0x'],
    ['x + 0.5', 'x + 0.5']
  ]
  for(const [input, expected] of samples){
    assert.equal(R.normalizeSignArtifacts(input), expected)
  }
})

test('school tasks: generated tasks are sane and canonical answers pass checker', ()=>{
  const forcedTypes = ['auto', 'equation', 'inequality', 'system', 'parameter']
  for(let i=0;i<140;i++){
    const level = 1 + (i % 4)
    const forcedType = forcedTypes[i % forcedTypes.length]
    const mode = i % 3===0 ? 'safe' : (i % 3===1 ? 'balanced' : 'edgy')
    const schoolTopic = SCHOOL_TOPICS[i % SCHOOL_TOPICS.length]
    const task = R.generateTask(level, forcedType, mode, schoolTopic)
    assert(task, `task is null on iteration ${i}`)
    assert(!hasBadText(task.statementTitle), `bad statementTitle on iteration ${i}`)
    assert(!hasBadText(task.statementTex), `bad statementTex on iteration ${i}`)
    assert(!hasBadText(task.statement), `bad statement on iteration ${i}`)

    const spec = R.buildSchoolCheckSpec(task)
    if(spec.type==='none') continue
    const input = canonicalInputForSpec(spec)
    const checked = R.checkBySpec(spec, input)
    assert.equal(checked.ok, true, `checker failed for school task #${i}: ${checked.message}`)

    const rendered = R.renderSolutionSteps((task.solution && task.solution.lines) || [])
    assert.equal(hasLatexLeak(rendered), false, `latex leaked in school solution #${i}: ${rendered}`)
  }
})

test('new school templates: canonical answers pass checker', ()=>{
  for(const name of SCHOOL_TEMPLATE_NAMES){
    for(let i=0;i<20;i++){
      const task = R.Templates[name]()
      const spec = R.buildSchoolCheckSpec(task)
      assert.notEqual(spec.type, 'none', `${name} should be checkable`)
      assertCheckable(spec, name)
      const rendered = R.renderSolutionSteps(task.solutionLines || [])
      assert.equal(hasLatexLeak(rendered), false, `latex leaked in ${name}: ${rendered}`)
    }
  }
})

test('printer: products of linear factors keep parentheses', ()=>{
  for(let i=0;i<30;i++){
    const task = R.Templates.inequalityQuadratic()
    const tex = R.Print.tex(task.left)
    assert.equal(tex.includes('\\cdot'), false, `linear factors should not be joined with dot: ${tex}`)
    for(const factor of task.left.args){
      if(factor.op==='linear' && factor.data.b!==0){
        const expected = `\\left(${R.Print.tex(factor)}\\right)`
        assert(tex.includes(expected), `missing parentheses around factor ${expected}: ${tex}`)
      }
    }
  }
})

test('calc tasks: generation remains finite and checker accepts canonical input', ()=>{
  for(let i=0;i<180;i++){
    const topic = CALC_TOPICS[i % CALC_TOPICS.length]
    const task = R.CalcGen.generate(topic)
    assert(task, `calc task null at iteration ${i}`)
    assert(!hasBadText(task.title), `bad calc title on iteration ${i}`)
    assert(!hasBadText(task.tex), `bad calc tex on iteration ${i}`)
    assert(!hasBadText(task.answerTex), `bad calc answerTex on iteration ${i}`)
    assert.equal(hasUglyZeroShift(R.normalizeSignArtifacts(`${task.tex} ${(task.solutionLines || []).join(' ')}`)), false, `ugly zero shift in calc task #${i}`)
    assert(Array.isArray(task.solutionLines) && task.solutionLines.length>0, `no calc solution lines on iteration ${i}`)
    const rendered = R.renderSolutionSteps(task.solutionLines)
    assert.equal(hasLatexLeak(rendered), false, `latex leaked in calc solution #${i}: ${rendered}`)

    assertCheckable(task.checkSpec, `calc task #${i}`)
  }
})

test('linalg tasks: canonical matrix/vector answers pass checker for all sizes', ()=>{
  for(const topic of LINALG_TOPICS){
    for(const size of LINALG_SIZES){
      const task = R.LinalgGen.generate(topic, size)
      assert(task, `linalg task null for ${topic}/${size}`)
      assert(!hasBadText(task.title), `bad linalg title for ${topic}/${size}`)
      assert(!hasBadText(task.tex), `bad linalg tex for ${topic}/${size}`)
      assert(task.checkSpec, `missing checkSpec for ${topic}/${size}`)
      const rendered = R.renderSolutionSteps(task.solutionLines)
      assert.equal(hasLatexLeak(rendered), false, `latex leaked in linalg ${topic}/${size}: ${rendered}`)
      assertCheckable(task.checkSpec, `linalg ${topic}/${size}`)
    }
  }
})

test('all topic/level combinations stay finite and checkable', ()=>{
  const forcedTypes = ['auto', 'equation', 'inequality', 'system', 'parameter']
  for(const level of [1, 2, 3, 4]){
    for(const schoolTopic of SCHOOL_TOPICS){
      for(const forcedType of forcedTypes){
        const task = R.generateTask(level, forcedType, 'balanced', schoolTopic)
        assert(task, `school task null for ${forcedType}/${schoolTopic}/level ${level}`)
        assert(!hasBadText(task.statementTex || task.statement), `bad school statement for ${forcedType}/${schoolTopic}/level ${level}`)
        const spec = R.buildSchoolCheckSpec(task)
        if(spec.type!=='none') assertCheckable(spec, `school ${forcedType}/${schoolTopic}/level ${level}`)
      }
    }

    for(const topic of CALC_TOPICS){
      const task = R.CalcGen.generate(topic, level)
      assert(task, `calc task null for ${topic}/level ${level}`)
      assert(!hasBadText(task.tex), `bad calc tex for ${topic}/level ${level}`)
      assert.equal(hasUglyZeroShift(R.normalizeSignArtifacts(`${task.tex} ${(task.solutionLines || []).join(' ')}`)), false, `ugly zero shift in calc ${topic}/level ${level}`)
      assertCheckable(task.checkSpec, `calc ${topic}/level ${level}`)
    }

    for(const topic of LINALG_TOPICS){
      for(const size of LINALG_SIZES){
        const task = R.LinalgGen.generate(topic, size, level)
        assert(task, `linalg task null for ${topic}/${size}/level ${level}`)
        assert(!hasBadText(task.tex), `bad linalg tex for ${topic}/${size}/level ${level}`)
        assertCheckable(task.checkSpec, `linalg ${topic}/${size}/level ${level}`)
      }
    }
  }
})

test('calc and linalg difficulty levels generate valid tasks', ()=>{
  for(const level of [1, 2, 3, 4]){
    const calcTask = R.CalcGen.generate('auto', level)
    assert(calcTask, `calc task null at difficulty ${level}`)
    assert(!hasBadText(calcTask.tex), `bad calc tex at difficulty ${level}`)
    assert.equal(R.checkBySpec(calcTask.checkSpec, canonicalInputForSpec(calcTask.checkSpec)).ok, true)

    const linalgTask = R.LinalgGen.generate('auto', 'auto', level)
    assert(linalgTask, `linalg task null at difficulty ${level}`)
    assert(!hasBadText(linalgTask.tex), `bad linalg tex at difficulty ${level}`)
    assert.equal(R.checkBySpec(linalgTask.checkSpec, canonicalInputForSpec(linalgTask.checkSpec)).ok, true)
  }
})
