import assert from "node:assert/strict";
import test from "node:test";
import {annotationStorageKey, appendNotePoint, intersectsNote, notePath, pointerPoint, readPageNotes, writePageNotes} from "../components/pdfAnnotations.js";

test("PDF ink coordinates follow the sheet while zoomed", () => {
  const regular = pointerPoint({clientX:210, clientY:140}, {left:10, top:20, width:400, height:600});
  const enlarged = pointerPoint({clientX:420, clientY:280}, {left:20, top:40, width:800, height:1200});
  assert.deepEqual(regular, enlarged);
  assert.deepEqual(pointerPoint({clientX:5, clientY:900}, {left:10, top:20, width:400, height:600}), [0,4096]);
  const points = [...regular];
  appendNotePoint(points, [regular[0] + 1, regular[1]]);
  assert.deepEqual(points, regular);
  assert.match(notePath(points, 1536), /^M .* l 0\.01 0$/);
});

test("eraser hits a stroke segment between its sampled points", () => {
  const pen = {id:"a", tool:"pen", points:[512,1024,3584,1024]};
  assert(intersectsNote(pen,[2048,1024],1536));
  assert(!intersectsNote(pen,[2048,1280],1536));
  assert(intersectsNote({...pen,tool:"highlight"},[2048,1070],1536));
});

test("PDF notes are isolated per attempt and page and handle failed persistence", () => {
  const data = new Map();
  const storage = {getItem:key=>data.get(key), setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key)};
  const key = annotationStorageKey("attempt/1",1);
  const notes = [{id:"note", tool:"pen", points:[10,20]}];
  assert(writePageNotes(storage,key,notes));
  assert.deepEqual(readPageNotes(storage,key),notes);
  assert.deepEqual(readPageNotes(storage,annotationStorageKey("attempt/1",2)),[]);
  assert.deepEqual(readPageNotes(storage,annotationStorageKey("attempt/2",1)),[]);
  assert(writePageNotes(storage,key,[]));
  assert(!data.has(key));
  assert(!writePageNotes({setItem(){throw new Error("quota");}},key,notes));
});
