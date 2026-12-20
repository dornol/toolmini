# minidump-stackwalk --json 결과에서 비교할 것만 뽑는다 (경로는 파일 이름만)
import json, sys, os
out = {}
for f in sorted(os.listdir('/w')):
    if not f.endswith('.json'):
        continue
    d = json.load(open('/w/' + f))
    ci = d.get('crash_info') or {}
    ct = ci.get('crashing_thread')
    out[f[:-5]] = {
        'status': d.get('status'),
        'os': d['system_info'].get('os'), 'os_ver': d['system_info'].get('os_ver'), 'cpu_arch': d['system_info'].get('cpu_arch'), 'cpu_count': d['system_info'].get('cpu_count'),
        'pid': d.get('pid'),
        'crash': {'type': ci.get('type'), 'address': ci.get('address'), 'thread': d['threads'][ct]['thread_id'] if ct is not None else None},
        'modules': [{k: m.get(k) for k in ['base_addr', 'end_addr', 'filename', 'version', 'code_id', 'debug_file', 'debug_id']} for m in d['modules']],
        'unloaded': [{k: m.get(k) for k in ['base_addr', 'end_addr', 'filename']} for m in d.get('unloaded_modules') or []],
        'threads': [{'id': t['thread_id'], 'name': t.get('thread_name'), 'ip': t['frames'][0]['offset'] if t['frames'] else None} for t in d['threads']],
        'crash_frames': [[fr['offset'], fr['trust']] for fr in (d['threads'][ct]['frames'] if ct is not None else [])],
    }
json.dump(out, open('/out/stackwalk.json', 'w'), indent=1, sort_keys=True)
