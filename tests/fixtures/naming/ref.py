# Python inflection(Rails ActiveSupport 이식)의 singularize, staticcheck 의 Go 약어 목록 → /out/ref-python.json
import json, re, sys
sys.path.insert(0, '/pip')
import inflection
C = json.load(open('/fx/cases.json'))
src = open('/w/config.go', encoding='utf-8').read()
m = re.search(r'Initialisms:\s*\[\]string\{(.*?)\}', src, re.S)
init = re.findall(r'"([A-Z0-9]+)"', m.group(1))
json.dump({'singular': {w: inflection.singularize(w) for w in C['plurals']}, 'goInitialisms': sorted(init)}, open('/out/ref-python.json', 'w'), indent=1, sort_keys=True)
print('inflection ' + inflection.__version__ + ', staticcheck 2025.1.1 config.go')
