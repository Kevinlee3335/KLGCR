import {describe,it,expect} from "vitest";
import {checkoutProgress,hasOnlyHousekeepingNotes,isHousekeepingDefect,isRepairDefect} from "./checkouts";
describe("check-out repair progress",()=>{
 it("excludes legacy No Defect markers without deleting them",()=>expect(checkoutProgress([{description:"No Defect",status:"open"}])).toEqual({total:0,completed:0,remaining:0,percent:100}));
 it("keeps partially completed rooms in rectification",()=>expect(checkoutProgress([{description:"Fan",status:"rectified"},{description:"Tap",status:"open"},{description:"No defects",status:"open"}])).toEqual({total:2,completed:1,remaining:1,percent:50}));
 it("only finishes after every real repair",()=>expect(checkoutProgress([{description:"Fan",status:"rectified"},{description:"Tap",status:"rectified"}]).remaining).toBe(0));
 it("handles zero and rounded progress",()=>{expect(checkoutProgress([]).percent).toBe(100);expect(checkoutProgress([{description:"a",status:"rectified"},{description:"b",status:"open"},{description:"c",status:"open"}]).percent).toBe(33)});
});

describe("confirmed cleaning-only classification",()=>{
 it.each(["Fan dirty","Toilet dirty","Floor dirty","WC dirty","Sink dirty","Curtain dirty","Floor trap dirty","Table dirty","Door dirty","Wardrobe dirty","Bed dirty","  FAN\t  DIRTY!  "," FLOOR\tTRAP   dirty. "])("excludes only %s from maintenance progress",description=>{
  expect(isHousekeepingDefect({description})).toBe(true);
  expect(isRepairDefect({description})).toBe(false);
  expect(checkoutProgress([{description,status:"open"}])).toEqual({total:0,completed:0,remaining:0,percent:100});
 });
 it.each(["Window dirty","Mattress dirty","Ceiling dirty","Wall dirty","Door dirty and lock broken","Wardrobe dirty and moldy","Bed dirty and broken","Fan dirty and noisy","Toilet dirty and moldy","Curtain dirty and torn","Floor trap dirty and clogged","Table dirty and broken","WC clogged","Sink leaking","Floor moldy","Floor dirty / sink leaking","","No Defect"])("does not treat %s as an approved dirty finding",description=>{
  expect(isHousekeepingDefect({description})).toBe(false);
  expect(isRepairDefect({description})).toBe(description!=="No Defect");
 });
 it("requires every source note and actual defect to be free of repairs",()=>{
  const notes="FAN DIRTY\r\n\nToilet dirty.\nFloor dirty\nWC dirty!\nSink dirty\nCurtain dirty\nFloor trap dirty\nTable dirty\nDoor dirty\nWardrobe dirty\nBed dirty";
  expect(hasOnlyHousekeepingNotes(notes)).toBe(true);
  expect(hasOnlyHousekeepingNotes("No Defect")).toBe(true);
  expect(hasOnlyHousekeepingNotes(notes+"\nWindow dirty")).toBe(false);
  expect(hasOnlyHousekeepingNotes(notes+"\nWall moldy")).toBe(false);
  expect(hasOnlyHousekeepingNotes("Fan dirty; Sink dirty")).toBe(false);
  expect(hasOnlyHousekeepingNotes(" \r\n ")).toBe(false);
  expect(checkoutProgress([{description:"Fan dirty",status:"open"},{description:"Sink leaking",status:"open"}])).toEqual({total:1,completed:0,remaining:1,percent:0});
 });
});
