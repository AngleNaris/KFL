// Declaration vocabulary shared by validation and --print-schema.
export const ACTIONS = {
  click: { selector: 'selector' },
  hover: { selector: 'selector' },
  focus: { selector: 'selector' },
  fill: { selector: 'selector', value: 'string' },
  key: { key: 'selector', selector: 'selector?' },
  drag: { selector: 'selector', to: 'selector' },
  wheel: { dy: 'number', dx: 'number?', selector: 'selector?' },
  wait: { selector: 'selector' },
};
export const ASSERTIONS = { visible: null, hidden: null, text: 'string', value: 'string', count: 'count' };
export const DISPOSITIONS = ['intentional-choice', 'approved-exception', 'inherited-baseline', 'out-of-scope'];
export const DENSITY_PAGES = ['editor', 'workbench', 'dashboard', 'landing'];
export const DENSITY_REGIONS = ['content', 'chrome', 'overlay'];
export const DENSITY_CLAIMS = ['pass', 'improved'];
export const DENSITY_SETTINGS = ['pageType', 'product', 'fixture', 'regions', 'contentUnits', 'keyTasks',
  'intent', 'claim', 'baseline', 'bezelContour', 'maxPixels', 'review'];

export function auditSchema(maxPixels) {
  const string = { type: 'string' };
  const nonempty = { ...string, pattern: '\\S' };
  const enumeration = (...values) => ({ enum: values });
  const array = (items, minItems = 0, maxItems) => ({ type: 'array', items, minItems, ...(maxItems ? { maxItems } : {}) });
  const obj = (properties, required = [], closed = false) => ({
    type: 'object', properties, ...(required.length ? { required } : {}), ...(closed ? { additionalProperties: false } : {}),
  });
  const int = (min, max) => ({ type: 'integer', minimum: min, ...(max ? { maximum: max } : {}) });
  const ref = name => ({ $ref: '#/$defs/' + name });
  const capturePath = { ...nonempty, description: 'Relative to --output-root. Supports {viewport} and {theme}. No traversal, symlinks or implicit overwrite.' };
  const timeout = { ...int(50, 15000), description: 'Milliseconds' };
  const kind = enumeration('initial', 'interaction');
  const maybeString = { anyOf: [nonempty, { type: 'null' }] };
  const common = {
    geometry: enumeration('rounded', 'square'), scopeSelector: maybeString, modalSelector: maybeString,
    viewport: ref('viewport'), theme: maybeString, assertionTimeoutMs: { ...timeout, default: 2500 },
    adoptedRules: array(nonempty), exemptions: array(ref('exemption')), density: ref('density'),
    microTargets: { anyOf: [nonempty, array(nonempty, 1)] }, microPad: int(4, 96), microScale: int(2, 4),
  };
  const multi = { viewports: array(ref('viewport'), 1), themes: array(common.theme, 1) };
  const triggerActions = { required: ['actions'], properties: { actions: {
    contains: { type: 'object', required: ['type'], properties: { type: enumeration(...Object.keys(ACTIONS).filter(a => a !== 'wait')) } },
  } } };
  const trees = {
    ...obj({ ...common, components: array(ref('component'), 1) }, ['components']),
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'KFL interaction manifest',
    description: 'Each state starts in a fresh browser context. State declarations override component then manifest defaults. Exemptions and adoptedRules accumulate. viewport defaults to 1280×900, geometry to rounded. Density is opt-in.',
    $defs: {
      viewport: obj({ width: int(1), height: int(1), label: nonempty }, ['width', 'height']),
      component: obj({ ...common, ...multi, name: nonempty, states: array(ref('state'), 1) }, ['name', 'states']),
      state: { ...obj({ ...common, ...multi, name: nonempty, route: { ...nonempty, description: 'HTTP(S) or a file within --html-root. Relative routes resolve against the manifest.' },
        kind: { ...kind, description: 'Inferred if omitted. Interaction requires a trigger other than wait, initial forbids such triggers.' },
        actions: array(ref('action')), assertions: array(ref('assertion'), 1),
        screenshot: capturePath, microCrops: capturePath,
      }, ['name', 'route', 'assertions']), allOf: [
        { if: { required: ['kind'], properties: { kind: { const: 'interaction' } } }, then: triggerActions },
        { if: { required: ['kind'], properties: { kind: { const: 'initial' } } }, then: { not: triggerActions } },
      ] },
      action: { oneOf: Object.entries(ACTIONS).map(([type, fields]) => {
        const properties = Object.fromEntries(Object.entries(fields).map(([key, raw]) => [key,
          { selector: nonempty, string, number: { type: 'number' } }[raw.replace(/\?$/, '')]]));
        return obj({ type: { const: type }, ...properties }, ['type', ...Object.keys(fields).filter(k => !fields[k].endsWith('?'))]);
      }) },
      assertion: { oneOf: Object.entries(ASSERTIONS).map(([type, expected]) =>
        obj({ type: { const: type }, selector: nonempty, timeoutMs: timeout, ...(expected ? { equals: expected === 'count' ? int(0) : string } : {}) },
          ['type', 'selector', ...(expected ? ['equals'] : [])])) },
      exemption: {
        ...obj({ rule: nonempty, check: nonempty, component: nonempty, selector: nonempty, approvedBy: nonempty, reason: nonempty,
          disposition: { ...enumeration(...DISPOSITIONS), default: DISPOSITIONS[0] } }, ['reason']),
        anyOf: [{ required: ['rule'] }, { required: ['check'] }],
      },
      density: { description: 'Omit to inherit. false disables inherited density. regions and review merge by key.',
        oneOf: [{ const: false }, ref('densitySettings')] },
    },
  };
  const densityString = { ...nonempty, maxLength: 1024 };
  const selectors = array(densityString, 0, 64);
  const densityFields = {
    pageType: enumeration(...DENSITY_PAGES), product: densityString, fixture: densityString,
    regions: obj(Object.fromEntries(DENSITY_REGIONS.map(k => [k, selectors])), [], true), contentUnits: selectors,
    keyTasks: array(obj({ name: densityString, selector: densityString }, ['name', 'selector'], true), 0, 64),
    intent: { const: 'reduce' }, claim: enumeration(...DENSITY_CLAIMS),
    baseline: { ...densityString, description: 'Local Report v2 path within the manifest directory. Comparisons require the same measured capture contract.' },
    bezelContour: { type: 'boolean' }, maxPixels: int(1, maxPixels),
    review: obj({ deltaScale: { type: 'number', exclusiveMinimum: 0, maximum: 1 } }, [], true),
  };
  trees.$defs.densitySettings = obj(Object.fromEntries(DENSITY_SETTINGS.map(k => [k, densityFields[k]])), [], true);
  return trees;
}
