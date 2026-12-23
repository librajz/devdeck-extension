import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/codec.js';
const {parse,format,convert,encode,decode,utf8}=GPCodec;

test('JSON formatting preserves large integers, exact decimal notation, duplicates and escaped punctuation',()=>{
  const text='{"z":900719925474099312345,"a":[null,{},true,1.02e-3],"a":"\\\"a:,\\\\","__proto__":-0}';
  const {root,duplicates,count}=parse(text);
  assert.equal(duplicates,1);
  assert.equal(count,9);
  assert.equal(format(root,0),text);
  assert.equal(convert(format(root,4),'minify'),text);
  assert.ok(convert(text,'sort').startsWith('{\n  "__proto__": -0,'));
  assert.equal(convert(convert(text,'escape'),'unescape'),text);
  assert.deepEqual(JSON.parse(convert('{"a":1,"b":[false,{}]}','format')),{a:1,b:[false,{}]});
  assert.throws(()=>convert('false','unescape'),/string/);
  assert.throws(()=>parse('{"a":true,}'),SyntaxError);
  assert.throws(()=>parse('['.repeat(102)+']'.repeat(102)),/complex/);
  assert.throws(()=>parse(' '.repeat(2000001)),/size/);
});
test('Base64 text, binary, URL-safe, padding, multiline and data URI round trips',()=>{
  for (const value of ['你好，世界 😃','a','ab','',String.fromCodePoint(0xfeff)+'x','x'.repeat(100000)]) {
    const bytes=new TextEncoder().encode(value);
    assert.equal(utf8(decode(encode(bytes))),value);
    assert.equal(utf8(decode(encode(bytes,true,false))),value);
  }
  const bytes=Uint8Array.of(251,255);
  assert.equal(encode(bytes,true,false),'-_8');
  assert.deepEqual(decode('data:application/octet-stream;base64,+/\n8='),bytes);
  assert.throws(()=>utf8(bytes));
  for (const s of ['a','???','a=b','xx=','====','A===']) assert.throws(()=>decode(s));
});
