"""Read the pinned Python source without importing server code or contacting a backend."""
import ast
import json
from pathlib import Path
import sys

tools = []
for module, name in [('structure', 'servicex_get_structure'), ('datasets', 'servicex_list_datasets'), ('transforms', 'servicex_list_transforms')]:
    tree = ast.parse((Path(sys.argv[1]) / (module + '.py')).read_text())
    constants = {node.targets[0].id: node.value.value for node in tree.body
                 if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)
                 and isinstance(node.value, ast.Constant)}
    fn, = [node for node in ast.walk(tree) if isinstance(node, ast.AsyncFunctionDef) and node.name == name]
    arg, = [arg for arg in fn.args.args if arg.arg == 'limit']
    schema = {'type': 'integer'}
    annotation = arg.annotation
    if isinstance(annotation, ast.Subscript):
        assert annotation.value.id == 'Annotated'
        base, field = annotation.slice.elts
        assert base.id == 'int' and field.func.id == 'Field'
        for keyword in field.keywords:
            if keyword.arg == 'description':
                continue
            key = {'ge': 'minimum', 'le': 'maximum'}[keyword.arg]
            value = keyword.value
            schema[key] = constants[value.id] if isinstance(value, ast.Name) else ast.literal_eval(value)
    else:
        assert annotation.id == 'int'
    tools.append({'name': name, 'inputSchema': {'type': 'object', 'properties': {'limit': schema}}})
print(json.dumps({'tools': tools}))
