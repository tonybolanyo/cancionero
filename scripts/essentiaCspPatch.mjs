/**
 * Strips all 6 legacy Emscripten embind dynamic code-generation calls
 * (`new Function(...)`, `new_(Function, ...)`, and `Function()("return this")`)
 * from `essentia.js/dist/essentia-wasm.web.js` so Essentia WASM runs strictly
 * under Content-Security-Policy headers without `'unsafe-eval'`.
 *
 * Every replacement is pure JavaScript (closures, `Reflect.construct`,
 * `Object.defineProperty`) with identical runtime semantics.
 */
const PATCH_RULES = [
  {
    name: 'createNamedFunction',
    find: 'function createNamedFunction(name,body){name=makeLegalFunctionName(name);return new Function("body","return function "+name+"() {\\n"+\'    "use strict";\'+"    return body.apply(this, arguments);\\n"+"};\\n")(body)}',
    replace:
      'function createNamedFunction(name,body){name=makeLegalFunctionName(name);var fn=function(){"use strict";return body.apply(this,arguments);};try{Object.defineProperty(fn,"name",{value:name});}catch(e){}return fn;}'
  },
  {
    name: 'embind__requireFunction makeDynCaller',
    find: 'function makeDynCaller(dynCall){var args=[];for(var i=1;i<signature.length;++i){args.push("a"+i)}var name="dynCall_"+signature+"_"+rawFunction;var body="return function "+name+"("+args.join(", ")+") {\\n";body+="    return dynCall(rawFunction"+(args.length?", ":"")+args.join(", ")+");\\n";body+="};\\n";return new Function("dynCall","rawFunction",body)(dynCall,rawFunction)}',
    replace:
      'function makeDynCaller(dynCall){var argCount=Math.max(0,signature.length-1);var fn=function(){return dynCall.apply(null,[rawFunction].concat(Array.prototype.slice.call(arguments,0,argCount)));};try{Object.defineProperty(fn,"name",{value:"dynCall_"+signature+"_"+rawFunction});}catch(e){}return fn;}'
  },
  {
    name: 'craftInvokerFunction',
    find: 'function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and \'this\' types!")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!=="void";var argsList="";var argsListWired="";for(var i=0;i<argCount-2;++i){argsList+=(i!==0?", ":"")+"arg"+i;argsListWired+=(i!==0?", ":"")+"arg"+i+"Wired"}var invokerFnBody="return function "+makeLegalFunctionName(humanName)+"("+argsList+") {\\n"+"if (arguments.length !== "+(argCount-2)+") {\\n"+"throwBindingError(\'function "+humanName+" called with \' + arguments.length + \' arguments, expected "+(argCount-2)+" args!\');\\n"+"}\\n";if(needsDestructorStack){invokerFnBody+="var destructors = [];\\n"}var dtorStack=needsDestructorStack?"destructors":"null";var args1=["throwBindingError","invoker","fn","runDestructors","retType","classParam"];var args2=[throwBindingError,cppInvokerFunc,cppTargetFunc,runDestructors,argTypes[0],argTypes[1]];if(isClassMethodFunc){invokerFnBody+="var thisWired = classParam.toWireType("+dtorStack+", this);\\n"}for(var i=0;i<argCount-2;++i){invokerFnBody+="var arg"+i+"Wired = argType"+i+".toWireType("+dtorStack+", arg"+i+"); // "+argTypes[i+2].name+"\\n";args1.push("argType"+i);args2.push(argTypes[i+2])}if(isClassMethodFunc){argsListWired="thisWired"+(argsListWired.length>0?", ":"")+argsListWired}invokerFnBody+=(returns?"var rv = ":"")+"invoker(fn"+(argsListWired.length>0?", ":"")+argsListWired+");\\n";if(needsDestructorStack){invokerFnBody+="runDestructors(destructors);\\n"}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){var paramName=i===1?"thisWired":"arg"+(i-2)+"Wired";if(argTypes[i].destructorFunction!==null){invokerFnBody+=paramName+"_dtor("+paramName+"); // "+argTypes[i].name+"\\n";args1.push(paramName+"_dtor");args2.push(argTypes[i].destructorFunction)}}}if(returns){invokerFnBody+="var ret = retType.fromWireType(rv);\\n"+"return ret;\\n"}else{}invokerFnBody+="}\\n";args1.push(invokerFnBody);var invokerFunction=new_(Function,args1).apply(null,args2);return invokerFunction}',
    replace:
      'function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and \'this\' types!")}var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}var returns=argTypes[0].name!=="void";var expectedArgs=argCount-2;var retType=argTypes[0];var classParam=argTypes[1];var invokerFunction=function(){if(arguments.length!==expectedArgs){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expectedArgs+" args!")}var destructors=needsDestructorStack?[]:null;var callArgs=[cppTargetFunc];var thisWired;if(isClassMethodFunc){thisWired=classParam.toWireType(destructors,this);callArgs.push(thisWired)}var wiredArgs=new Array(expectedArgs);for(var i=0;i<expectedArgs;++i){wiredArgs[i]=argTypes[i+2].toWireType(destructors,arguments[i]);callArgs.push(wiredArgs[i])}var rv=cppInvokerFunc.apply(null,callArgs);if(needsDestructorStack){runDestructors(destructors)}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){var dtor=argTypes[i].destructorFunction;if(dtor!==null){dtor(i===1?thisWired:wiredArgs[i-2])}}}if(returns){return retType.fromWireType(rv)}};try{Object.defineProperty(invokerFunction,"name",{value:makeLegalFunctionName(humanName)});}catch(e){}return invokerFunction;}'
  },
  {
    name: 'emval_get_global',
    find: 'function emval_get_global(){if(typeof globalThis==="object"){return globalThis}return function(){return Function}()("return this")()}',
    replace:
      'function emval_get_global(){if(typeof globalThis==="object"){return globalThis}if(typeof self==="object"){return self}if(typeof window==="object"){return window}return typeof global==="object"?global:undefined;}'
  },
  {
    name: '__emval_get_method_caller',
    find: 'function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var signatureName=retType.name+"_$"+types.slice(1).map(function(t){return t.name}).join("_")+"$";var params=["retType"];var args=[retType];var argsList="";for(var i=0;i<argCount-1;++i){argsList+=(i!==0?", ":"")+"arg"+i;params.push("argType"+i);args.push(types[1+i])}var functionName=makeLegalFunctionName("methodCaller_"+signatureName);var functionBody="return function "+functionName+"(handle, name, destructors, args) {\\n";var offset=0;for(var i=0;i<argCount-1;++i){functionBody+="    var arg"+i+" = argType"+i+".readValueFromPointer(args"+(offset?"+"+offset:"")+");\\n";offset+=types[i+1]["argPackAdvance"]}functionBody+="    var rv = handle[name]("+argsList+");\\n";for(var i=0;i<argCount-1;++i){if(types[i+1]["deleteObject"]){functionBody+="    argType"+i+".deleteObject(arg"+i+");\\n"}}if(!retType.isVoid){functionBody+="    return retType.toWireType(destructors, rv);\\n"}functionBody+="};\\n";params.push(functionBody);var invokerFunction=new_(Function,params).apply(null,args);return __emval_addMethodCaller(invokerFunction)}',
    replace:
      'function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];var signatureName=retType.name+"_$"+types.slice(1).map(function(t){return t.name}).join("_")+"$";var functionName=makeLegalFunctionName("methodCaller_"+signatureName);var argTypesOnly=types.slice(1);var invokerFunction=function(handle,name,destructors,args){var offset=0;var callArgs=new Array(argTypesOnly.length);for(var i=0;i<argTypesOnly.length;++i){callArgs[i]=argTypesOnly[i].readValueFromPointer(args+offset);offset+=argTypesOnly[i]["argPackAdvance"]}var rv=handle[name].apply(handle,callArgs);for(var i=0;i<argTypesOnly.length;++i){if(argTypesOnly[i]["deleteObject"]){argTypesOnly[i].deleteObject(callArgs[i])}}if(!retType.isVoid){return retType.toWireType(destructors,rv)}};try{Object.defineProperty(invokerFunction,"name",{value:functionName});}catch(e){}return __emval_addMethodCaller(invokerFunction);}'
  },
  {
    name: 'craftEmvalAllocator',
    find: 'function craftEmvalAllocator(argCount){var argsList="";for(var i=0;i<argCount;++i){argsList+=(i!==0?", ":"")+"arg"+i}var functionBody="return function emval_allocator_"+argCount+"(constructor, argTypes, args) {\\n";for(var i=0;i<argCount;++i){functionBody+="var argType"+i+" = requireRegisteredType(Module[\'HEAP32\'][(argTypes >>> 2) + "+i+\'], "parameter \'+i+\'");\\n\'+"var arg"+i+" = argType"+i+".readValueFromPointer(args);\\n"+"args += argType"+i+"[\'argPackAdvance\'];\\n"}functionBody+="var obj = new constructor("+argsList+");\\n"+"return __emval_register(obj);\\n"+"}\\n";return new Function("requireRegisteredType","Module","__emval_register",functionBody)(requireRegisteredType,Module,__emval_register)}',
    replace:
      'function craftEmvalAllocator(argCount){var fn=function(constructor,argTypes,args){var ctorArgs=[];for(var i=0;i<argCount;++i){var argType=requireRegisteredType(Module["HEAP32"][(argTypes>>>2)+i],"parameter "+i);ctorArgs.push(argType.readValueFromPointer(args));args+=argType["argPackAdvance"];}var obj=Reflect.construct(constructor,ctorArgs);return __emval_register(obj);};try{Object.defineProperty(fn,"name",{value:"emval_allocator_"+argCount});}catch(e){}return fn;}'
  }
];

const UMD_EXPORT_TAIL_RE = /if\s*\(\s*typeof exports\s*===\s*'object'[\s\S]*$/;
const FORBIDDEN_CODEGEN_RE = /\bnew\s+Function\s*\(|\bnew_\(\s*Function\b|return\s+Function\s*\}\(\)\(|\beval\s*\(/;

/**
 * Patches raw `essentia-wasm.web.js` source code into a CSP-safe ESM module.
 * Throws if any expected Emscripten pattern is missing or any dynamic string
 * evaluation remains, ensuring upgrades never silently regress CSP compliance.
 */
export function patchEssentiaWasmToEsm(rawSource) {
  let patched = rawSource;

  for (const rule of PATCH_RULES) {
    if (!patched.includes(rule.find)) {
      throw new Error(
        `[essentia-csp-patch] No se encontró el patrón esperado "${rule.name}" en essentia-wasm.web.js.`
      );
    }
    patched = patched.replace(rule.find, () => rule.replace);
  }

  if (FORBIDDEN_CODEGEN_RE.test(patched)) {
    throw new Error(
      '[essentia-csp-patch] Todavía queda evaluación dinámica de código en essentia-wasm.web.js tras el parcheo.'
    );
  }

  patched = patched.replace(UMD_EXPORT_TAIL_RE, '');
  return `${patched}\nexport default EssentiaWASM;\n`;
}
