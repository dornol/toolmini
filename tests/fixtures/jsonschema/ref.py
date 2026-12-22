# cases.json 의 스키마가 스키마로 맞는지(check_schema), 각 값의 검사 결과(맞는지, 오류가 난 값 위치) → ref.json
import json, sys
import jsonschema
from jsonschema import validators

c = json.load(open(sys.argv[1], encoding="utf-8"))

def run(schema, data):
    cls = validators.validator_for(schema, default=jsonschema.Draft202012Validator)
    cls.check_schema(schema)
    v = cls(schema)
    paths = sorted({"".join("/" + str(p).replace("~", "~0").replace("/", "~1") for p in e.absolute_path) for e in v.iter_errors(data)})
    return {"valid": not paths, "paths": paths, "draft": cls.__name__}

out = {
    "inferred": {k: [run(v["schema"], r["data"]) for r in v["results"]] for k, v in c["inferred"].items()},
    "hand": [[run(h["schema"], r["data"]) for r in h["results"]] for h in c["hand"]],
}
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
print()
