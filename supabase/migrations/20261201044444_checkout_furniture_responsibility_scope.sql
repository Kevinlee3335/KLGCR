-- Additive responsibility schema; activate existing rows after application deployment.
create table public.checkout_furniture_ownership_reference (
 block_code text not null check(block_code in ('A','B')),
 room_no text not null check(room_no ~ '^[AB][0-9]{3}$'),
 item text not null check(item in ('Divan','Mattress','Chair','Wardrobe','Bookshelf')),
 klg_quantity smallint not null check(klg_quantity>=0),
 utmspace_quantity smallint not null check(utmspace_quantity>=0),
 reference_version text not null default '2025-08' check(reference_version='2025-08'),
 primary key(block_code,room_no,item),check(left(room_no,1)=block_code)
);
-- Approved August 2025 inventories: 424 rooms, the exact existing five-item catalog.
insert into public.checkout_furniture_ownership_reference(block_code,room_no,item,klg_quantity,utmspace_quantity)
select left(r.room_no,1),r.room_no,(array['Divan','Mattress','Chair','Wardrobe','Bookshelf'])[i+1],
 (r.quantities->0->>i)::smallint,(r.quantities->1->>i)::smallint
from jsonb_each($catalog${"A101":[[0,0,0,0,1],[2,2,2,2,1]],"A102":[[0,0,0,0,1],[2,2,2,2,1]],"A103":[[0,0,0,0,1],[2,2,2,2,1]],"A104":[[2,2,2,2,1],[0,0,0,0,1]],"A105":[[2,2,2,2,1],[0,0,0,0,1]],"A106":[[2,2,2,2,1],[0,0,0,0,1]],"A107":[[2,2,2,2,1],[0,0,0,0,1]],"A108":[[2,2,2,2,1],[0,0,0,0,1]],"A109":[[2,2,2,2,1],[0,0,0,0,1]],"A110":[[2,2,2,2,1],[0,0,0,0,1]],"A111":[[0,0,0,0,1],[2,2,2,2,1]],"A201":[[0,0,0,0,1],[2,2,2,2,1]],"A202":[[0,0,0,0,1],[2,2,2,2,1]],"A203":[[0,0,0,0,1],[2,2,2,2,1]],"A204":[[0,0,0,0,1],[2,2,2,2,1]],"A205":[[0,0,0,0,1],[2,2,2,2,1]],"A206":[[0,0,0,0,1],[2,2,2,2,1]],"A207":[[0,0,0,0,1],[2,2,2,2,1]],"A208":[[2,2,2,2,1],[0,0,0,0,1]],"A209":[[2,2,2,2,1],[0,0,0,0,1]],"A210":[[2,2,2,2,1],[0,0,0,0,1]],"A211":[[2,2,2,2,1],[0,0,0,0,1]],"A212":[[2,2,2,2,1],[0,0,0,0,1]],"A213":[[2,2,2,2,1],[0,0,0,0,1]],"A214":[[2,2,2,2,1],[0,0,0,0,1]],"A215":[[0,0,0,0,1],[2,2,2,2,1]],"A216":[[0,0,0,0,1],[2,2,2,2,1]],"A217":[[0,0,0,0,1],[2,2,2,2,1]],"A218":[[0,0,0,0,1],[2,2,2,2,1]],"A219":[[0,0,0,0,1],[2,2,2,2,1]],"A220":[[2,2,2,2,2],[0,0,0,0,0]],"A221":[[4,4,4,4,3],[0,0,0,0,1]],"A222":[[4,4,4,4,3],[0,0,0,0,1]],"A223":[[2,2,2,2,2],[0,0,0,0,0]],"A224":[[2,2,2,2,2],[0,0,0,0,0]],"A225":[[2,2,2,2,2],[0,0,0,0,0]],"A226":[[2,2,2,2,2],[0,0,0,0,0]],"A227":[[2,2,2,2,2],[0,0,0,0,0]],"A228":[[2,2,2,2,2],[0,0,0,0,0]],"A229":[[4,4,4,4,3],[0,0,0,0,1]],"A230":[[4,4,4,4,3],[0,0,0,0,1]],"A301":[[0,0,0,0,1],[2,2,2,2,1]],"A302":[[0,0,0,0,1],[2,2,2,2,1]],"A303":[[0,0,0,0,1],[2,2,2,2,1]],"A304":[[0,0,0,0,1],[2,2,2,2,1]],"A305":[[0,0,0,0,1],[2,2,2,2,1]],"A306":[[0,0,0,0,1],[2,2,2,2,1]],"A307":[[0,0,0,0,1],[2,2,2,2,1]],"A308":[[2,2,2,2,1],[0,0,0,0,1]],"A309":[[2,2,2,2,1],[0,0,0,0,1]],"A310":[[2,2,2,2,1],[0,0,0,0,1]],"A311":[[2,2,2,2,1],[0,0,0,0,1]],"A312":[[2,2,2,2,1],[0,0,0,0,1]],"A313":[[2,2,2,2,1],[0,0,0,0,1]],"A314":[[2,2,2,2,1],[0,0,0,0,1]],"A315":[[0,0,0,0,1],[2,2,2,2,1]],"A316":[[0,0,0,0,1],[2,2,2,2,1]],"A317":[[0,0,0,0,1],[2,2,2,2,1]],"A318":[[0,0,0,0,1],[2,2,2,2,1]],"A319":[[0,0,0,0,1],[2,2,2,2,1]],"A320":[[2,2,2,2,2],[0,0,0,0,0]],"A321":[[4,4,4,4,3],[0,0,0,0,1]],"A322":[[4,4,4,4,3],[0,0,0,0,1]],"A323":[[2,2,2,2,2],[0,0,0,0,0]],"A324":[[2,2,2,2,2],[0,0,0,0,0]],"A325":[[2,2,2,2,2],[0,0,0,0,0]],"A326":[[2,2,2,2,2],[0,0,0,0,0]],"A327":[[2,2,2,2,2],[0,0,0,0,0]],"A328":[[2,2,2,2,2],[0,0,0,0,0]],"A329":[[4,4,4,4,3],[0,0,0,0,1]],"A330":[[4,4,4,4,3],[0,0,0,0,1]],"A401":[[0,0,0,0,1],[2,2,2,2,1]],"A402":[[0,0,0,0,1],[2,2,2,2,1]],"A403":[[0,0,0,0,1],[2,2,2,2,1]],"A404":[[0,0,0,0,1],[2,2,2,2,1]],"A405":[[0,0,0,0,1],[2,2,2,2,1]],"A406":[[0,0,0,0,1],[2,2,2,2,1]],"A407":[[2,2,2,2,1],[0,0,0,0,1]],"A408":[[2,2,2,2,1],[0,0,0,0,1]],"A409":[[2,2,2,2,1],[0,0,0,0,1]],"A410":[[2,2,2,2,1],[0,0,0,0,1]],"A411":[[2,2,2,2,1],[0,0,0,0,1]],"A412":[[2,2,2,2,1],[0,0,0,0,1]],"A413":[[2,2,2,2,1],[0,0,0,0,1]],"A414":[[1,1,1,1,1],[0,0,0,0,0]],"A415":[[2,2,2,2,1],[0,0,0,0,1]],"A416":[[0,0,0,0,1],[2,2,2,2,1]],"A417":[[0,0,0,0,1],[2,2,2,2,1]],"A418":[[0,0,0,0,1],[2,2,2,2,1]],"A419":[[0,0,0,0,1],[2,2,2,2,1]],"A420":[[2,2,2,2,2],[0,0,0,0,0]],"A421":[[4,4,4,4,3],[0,0,0,0,1]],"A422":[[4,4,4,4,3],[0,0,0,0,1]],"A423":[[2,2,2,2,2],[0,0,0,0,0]],"A424":[[2,2,2,2,2],[0,0,0,0,0]],"A425":[[2,2,2,2,2],[0,0,0,0,0]],"A426":[[2,2,2,2,2],[0,0,0,0,0]],"A427":[[2,2,2,2,2],[0,0,0,0,0]],"A428":[[2,2,2,2,2],[0,0,0,0,0]],"A429":[[4,4,4,4,3],[0,0,0,0,1]],"A430":[[4,4,4,4,3],[0,0,0,0,1]],"A501":[[0,0,0,0,1],[2,2,2,2,1]],"A502":[[0,0,0,0,1],[2,2,2,2,1]],"A503":[[1,1,1,1,1],[0,0,0,0,0]],"A504":[[1,1,1,1,1],[0,0,0,0,0]],"A505":[[1,1,1,1,1],[0,0,0,0,0]],"A506":[[0,0,0,0,1],[2,2,2,2,1]],"A507":[[0,0,0,0,1],[2,2,2,2,1]],"A508":[[0,0,0,0,1],[2,2,2,2,1]],"A509":[[0,0,0,0,1],[2,2,2,2,1]],"A510":[[2,2,2,2,1],[0,0,0,0,1]],"A511":[[2,2,2,2,1],[0,0,0,0,1]],"A512":[[2,2,2,2,1],[0,0,0,0,1]],"A513":[[2,2,2,2,1],[0,0,0,0,1]],"A514":[[0,0,0,0,1],[2,2,2,2,1]],"A515":[[0,0,0,0,1],[2,2,2,2,1]],"A516":[[0,0,0,0,1],[2,2,2,2,1]],"A517":[[0,0,0,0,1],[2,2,2,2,1]],"A518":[[0,0,0,0,1],[2,2,2,2,1]],"A519":[[0,0,0,0,1],[2,2,2,2,1]],"A520":[[2,2,2,2,2],[0,0,0,0,0]],"A521":[[4,4,4,4,3],[0,0,0,0,1]],"A522":[[4,4,4,4,3],[0,0,0,0,1]],"A523":[[2,2,2,2,2],[0,0,0,0,0]],"A524":[[2,2,2,2,2],[0,0,0,0,0]],"A525":[[2,2,2,2,2],[0,0,0,0,0]],"A526":[[2,2,2,2,2],[0,0,0,0,0]],"A527":[[2,2,2,2,2],[0,0,0,0,0]],"A528":[[2,2,2,2,2],[0,0,0,0,0]],"A529":[[4,4,4,4,3],[0,0,0,0,1]],"A530":[[4,4,4,4,3],[0,0,0,0,1]],"A601":[[0,0,0,0,1],[2,2,2,2,1]],"A602":[[0,0,0,0,1],[2,2,2,2,1]],"A603":[[0,0,0,0,1],[2,2,2,2,1]],"A604":[[0,0,0,0,1],[2,2,2,2,1]],"A605":[[0,0,0,0,1],[2,2,2,2,1]],"A606":[[0,0,0,0,1],[2,2,2,2,1]],"A607":[[0,0,0,0,1],[2,2,2,2,1]],"A608":[[2,2,2,2,1],[0,0,0,0,1]],"A609":[[2,2,2,2,1],[0,0,0,0,1]],"A610":[[2,2,2,2,1],[0,0,0,0,1]],"A611":[[2,2,2,2,1],[0,0,0,0,1]],"A612":[[2,2,2,2,1],[0,0,0,0,1]],"A613":[[2,2,2,2,1],[0,0,0,0,1]],"A614":[[2,2,2,2,1],[0,0,0,0,1]],"A615":[[0,0,0,0,1],[2,2,2,2,1]],"A616":[[0,0,0,0,1],[2,2,2,2,1]],"A617":[[0,0,0,0,1],[2,2,2,2,1]],"A618":[[0,0,0,0,1],[2,2,2,2,1]],"A619":[[0,0,0,0,1],[2,2,2,2,1]],"A620":[[2,2,2,2,2],[0,0,0,0,0]],"A621":[[4,4,4,4,3],[0,0,0,0,1]],"A622":[[4,4,4,4,3],[0,0,0,0,1]],"A623":[[2,2,2,2,2],[0,0,0,0,0]],"A624":[[2,2,2,2,2],[0,0,0,0,0]],"A625":[[4,4,4,4,3],[0,0,0,0,1]],"A626":[[4,4,4,4,3],[0,0,0,0,1]],"A701":[[0,0,0,0,1],[2,2,2,2,1]],"A702":[[0,0,0,0,1],[2,2,2,2,1]],"A703":[[0,0,0,0,1],[2,2,2,2,1]],"A704":[[0,0,0,0,1],[2,2,2,2,1]],"A705":[[0,0,0,0,1],[2,2,2,2,1]],"A706":[[0,0,0,0,1],[2,2,2,2,1]],"A707":[[2,2,2,2,1],[0,0,0,0,1]],"A708":[[2,2,2,2,1],[0,0,0,0,1]],"A709":[[2,2,2,2,1],[0,0,0,0,1]],"A710":[[2,2,2,2,1],[0,0,0,0,1]],"A711":[[2,2,2,2,1],[0,0,0,0,1]],"A712":[[2,2,2,2,1],[0,0,0,0,1]],"A713":[[2,2,2,2,1],[0,0,0,0,1]],"A714":[[2,2,2,2,1],[0,0,0,0,1]],"A715":[[0,0,0,0,1],[2,2,2,2,1]],"A716":[[0,0,0,0,1],[2,2,2,2,1]],"A717":[[0,0,0,0,1],[2,2,2,2,1]],"A718":[[0,0,0,0,1],[2,2,2,2,1]],"A719":[[0,0,0,0,1],[2,2,2,2,1]],"A720":[[2,2,2,2,2],[0,0,0,0,0]],"A721":[[4,4,4,4,3],[0,0,0,0,1]],"A722":[[4,4,4,4,3],[0,0,0,0,1]],"A723":[[4,4,4,4,2],[0,0,0,0,0]],"A724":[[2,2,2,2,2],[0,0,0,0,0]],"A725":[[4,4,4,4,3],[0,0,0,0,1]],"A726":[[4,4,4,4,3],[0,0,0,0,1]],"A801":[[0,0,0,0,1],[2,2,2,2,1]],"A802":[[0,0,0,0,1],[2,2,2,2,1]],"A803":[[0,0,0,0,1],[2,2,2,2,1]],"A804":[[0,0,0,0,1],[2,2,2,2,1]],"A805":[[0,0,0,0,1],[2,2,2,2,1]],"A806":[[2,2,2,2,1],[0,0,0,0,1]],"A807":[[2,2,2,2,1],[0,0,0,0,1]],"A808":[[2,2,2,2,1],[0,0,0,0,1]],"A809":[[2,2,2,2,1],[0,0,0,0,1]],"A810":[[0,0,0,0,1],[2,2,2,2,1]],"A811":[[0,0,0,0,1],[2,2,2,2,1]],"A812":[[0,0,0,0,1],[2,2,2,2,1]],"A813":[[0,0,0,0,1],[2,2,2,2,1]],"A814":[[2,2,2,2,2],[0,0,0,0,0]],"A815":[[4,4,4,4,3],[0,0,0,0,1]],"A816":[[4,4,4,4,3],[0,0,0,0,1]],"A817":[[2,2,2,2,2],[0,0,0,0,0]],"A818":[[2,2,2,2,2],[0,0,0,0,0]],"A819":[[4,4,4,4,3],[0,0,0,0,1]],"A820":[[4,4,4,4,3],[0,0,0,0,1]],"B101":[[0,0,0,0,0],[2,2,2,2,2]],"B102":[[0,0,0,0,0],[2,2,2,2,2]],"B103":[[0,0,0,0,0],[2,2,2,2,2]],"B104":[[0,0,0,0,0],[2,2,2,2,2]],"B105":[[0,0,0,0,0],[2,2,2,2,2]],"B106":[[4,4,4,4,4],[0,0,0,0,0]],"B107":[[4,4,4,4,4],[0,0,0,0,0]],"B108":[[0,0,0,0,0],[2,2,2,2,2]],"B109":[[0,0,0,0,0],[2,2,2,2,2]],"B110":[[0,0,0,0,0],[2,2,2,2,2]],"B111":[[0,0,0,0,0],[2,2,2,2,2]],"B112":[[0,0,0,0,0],[2,2,2,2,2]],"B113":[[0,0,0,0,0],[2,2,2,2,2]],"B114":[[0,0,0,0,0],[2,2,2,2,2]],"B115":[[0,0,0,0,0],[2,2,2,2,2]],"B116":[[0,0,0,0,0],[2,2,2,2,2]],"B117":[[0,0,0,0,0],[2,2,2,2,2]],"B118":[[0,0,0,0,0],[2,2,2,2,2]],"B119":[[0,0,0,0,0],[2,2,2,2,2]],"B120":[[0,0,0,0,0],[2,2,2,2,2]],"B121":[[0,0,0,0,0],[2,2,2,2,2]],"B122":[[0,0,0,0,0],[2,2,2,2,2]],"B123":[[0,0,0,0,0],[2,2,2,2,2]],"B124":[[0,0,0,0,0],[2,2,2,2,2]],"B125":[[0,0,0,0,0],[2,2,2,2,2]],"B126":[[0,0,0,0,0],[2,2,2,2,2]],"B127":[[0,0,0,0,0],[2,2,2,2,2]],"B201":[[0,0,0,0,0],[2,2,2,2,2]],"B202":[[0,0,0,0,0],[2,2,2,2,2]],"B203":[[0,0,0,0,0],[2,2,2,2,2]],"B204":[[0,0,0,0,0],[2,2,2,2,2]],"B205":[[0,0,0,0,0],[2,2,2,2,2]],"B206":[[0,0,0,0,0],[2,2,2,2,2]],"B207":[[0,0,0,0,0],[2,2,2,2,2]],"B208":[[0,0,0,0,0],[2,2,2,2,2]],"B209":[[0,0,0,0,0],[2,2,2,2,2]],"B210":[[0,0,0,0,0],[2,2,2,2,2]],"B211":[[4,4,4,4,4],[0,0,0,0,0]],"B212":[[4,4,4,4,4],[0,0,0,0,0]],"B213":[[0,0,0,0,0],[2,2,2,2,2]],"B214":[[0,0,0,0,0],[2,2,2,2,2]],"B215":[[0,0,0,0,0],[2,2,2,2,2]],"B216":[[0,0,0,0,0],[2,2,2,2,2]],"B217":[[0,0,0,0,0],[2,2,2,2,2]],"B218":[[0,0,0,0,0],[2,2,2,2,2]],"B219":[[0,0,0,0,0],[2,2,2,2,2]],"B220":[[0,0,0,0,0],[2,2,2,2,2]],"B221":[[0,0,0,0,0],[2,2,2,2,2]],"B222":[[0,0,0,0,0],[2,2,2,2,2]],"B223":[[0,0,0,0,0],[2,2,2,2,2]],"B224":[[0,0,0,0,0],[2,2,2,2,2]],"B225":[[0,0,0,0,0],[2,2,2,2,2]],"B226":[[0,0,0,0,0],[2,2,2,2,2]],"B227":[[0,0,0,0,0],[2,2,2,2,2]],"B228":[[0,0,0,0,0],[2,2,2,2,2]],"B229":[[0,0,0,0,0],[2,2,2,2,2]],"B230":[[0,0,0,0,0],[2,2,2,2,2]],"B231":[[0,0,0,0,0],[2,2,2,2,2]],"B232":[[0,0,0,0,0],[2,2,2,2,2]],"B301":[[0,0,0,0,0],[2,2,2,2,2]],"B302":[[0,0,0,0,0],[2,2,2,2,2]],"B303":[[0,0,0,0,0],[2,2,2,2,2]],"B304":[[0,0,0,0,0],[2,2,2,2,2]],"B305":[[0,0,0,0,0],[2,2,2,2,2]],"B306":[[0,0,0,0,0],[2,2,2,2,2]],"B307":[[0,0,0,0,0],[2,2,2,2,2]],"B308":[[0,0,0,0,0],[2,2,2,2,2]],"B309":[[0,0,0,0,0],[2,2,2,2,2]],"B310":[[0,0,0,0,0],[2,2,2,2,2]],"B311":[[4,4,4,4,4],[0,0,0,0,0]],"B312":[[4,4,4,4,4],[0,0,0,0,0]],"B313":[[0,0,0,0,0],[2,2,2,2,2]],"B314":[[0,0,0,0,0],[2,2,2,2,2]],"B315":[[0,0,0,0,0],[2,2,2,2,2]],"B316":[[0,0,0,0,0],[2,2,2,2,2]],"B317":[[0,0,0,0,0],[2,2,2,2,2]],"B318":[[0,0,0,0,0],[2,2,2,2,2]],"B319":[[0,0,0,0,0],[2,2,2,2,2]],"B320":[[0,0,0,0,0],[2,2,2,2,2]],"B321":[[0,0,0,0,0],[2,2,2,2,2]],"B322":[[0,0,0,0,0],[2,2,2,2,2]],"B323":[[0,0,0,0,0],[2,2,2,2,2]],"B324":[[0,0,0,0,0],[2,2,2,2,2]],"B325":[[0,0,0,0,0],[2,2,2,2,2]],"B326":[[0,0,0,0,0],[2,2,2,2,2]],"B327":[[0,0,0,0,0],[2,2,2,2,2]],"B328":[[0,0,0,0,0],[2,2,2,2,2]],"B329":[[0,0,0,0,0],[2,2,2,2,2]],"B330":[[0,0,0,0,0],[2,2,2,2,2]],"B331":[[0,0,0,0,0],[2,2,2,2,2]],"B332":[[0,0,0,0,0],[2,2,2,2,2]],"B401":[[2,2,2,2,2],[0,0,0,0,0]],"B402":[[2,2,2,2,2],[0,0,0,0,0]],"B403":[[2,2,2,2,2],[0,0,0,0,0]],"B404":[[2,2,2,2,2],[0,0,0,0,0]],"B405":[[2,2,2,2,2],[0,0,0,0,0]],"B406":[[2,2,2,2,2],[0,0,0,0,0]],"B407":[[2,2,2,2,2],[0,0,0,0,0]],"B408":[[2,2,2,2,2],[0,0,0,0,0]],"B409":[[2,2,2,2,2],[0,0,0,0,0]],"B410":[[2,2,2,2,2],[0,0,0,0,0]],"B411":[[4,4,4,4,4],[0,0,0,0,0]],"B412":[[4,4,4,4,4],[0,0,0,0,0]],"B413":[[2,2,2,2,2],[0,0,0,0,0]],"B414":[[0,0,0,0,0],[2,2,2,2,2]],"B415":[[2,2,2,2,2],[0,0,0,0,0]],"B416":[[0,0,0,0,0],[2,2,2,2,2]],"B417":[[0,0,0,0,0],[2,2,2,2,2]],"B418":[[0,0,0,0,0],[2,2,2,2,2]],"B419":[[2,2,2,2,2],[0,0,0,0,0]],"B420":[[2,2,2,2,2],[0,0,0,0,0]],"B421":[[2,2,2,2,2],[0,0,0,0,0]],"B422":[[2,2,2,2,2],[0,0,0,0,0]],"B423":[[2,2,2,2,2],[0,0,0,0,0]],"B424":[[2,2,2,2,2],[0,0,0,0,0]],"B425":[[2,2,2,2,2],[0,0,0,0,0]],"B426":[[2,2,2,2,2],[0,0,0,0,0]],"B427":[[2,2,2,2,2],[0,0,0,0,0]],"B428":[[2,2,2,2,2],[0,0,0,0,0]],"B429":[[2,2,2,2,2],[0,0,0,0,0]],"B430":[[2,2,2,2,2],[0,0,0,0,0]],"B431":[[2,2,2,2,2],[0,0,0,0,0]],"B432":[[2,2,2,2,2],[0,0,0,0,0]],"B501":[[2,2,2,2,2],[0,0,0,0,0]],"B502":[[2,2,2,2,2],[0,0,0,0,0]],"B503":[[2,2,2,2,2],[0,0,0,0,0]],"B504":[[2,2,2,2,2],[0,0,0,0,0]],"B505":[[2,2,2,2,2],[0,0,0,0,0]],"B506":[[2,2,2,2,2],[0,0,0,0,0]],"B507":[[2,2,2,2,2],[0,0,0,0,0]],"B508":[[2,2,2,2,2],[0,0,0,0,0]],"B509":[[2,2,2,2,2],[0,0,0,0,0]],"B510":[[2,2,2,2,2],[0,0,0,0,0]],"B511":[[4,4,4,4,4],[0,0,0,0,0]],"B512":[[4,4,4,4,4],[0,0,0,0,0]],"B513":[[2,2,2,2,2],[0,0,0,0,0]],"B514":[[1,1,1,1,1],[0,0,0,0,0]],"B515":[[2,2,2,2,2],[0,0,0,0,0]],"B516":[[2,2,2,2,2],[0,0,0,0,0]],"B517":[[2,2,2,2,2],[0,0,0,0,0]],"B518":[[2,2,2,2,2],[0,0,0,0,0]],"B519":[[2,2,2,2,2],[0,0,0,0,0]],"B520":[[2,2,2,2,2],[0,0,0,0,0]],"B521":[[2,2,2,2,2],[0,0,0,0,0]],"B522":[[2,2,2,2,2],[0,0,0,0,0]],"B523":[[2,2,2,2,2],[0,0,0,0,0]],"B524":[[2,2,2,2,2],[0,0,0,0,0]],"B525":[[2,2,2,2,2],[0,0,0,0,0]],"B526":[[2,2,2,2,2],[0,0,0,0,0]],"B527":[[2,2,2,2,2],[0,0,0,0,0]],"B528":[[2,2,2,2,2],[0,0,0,0,0]],"B529":[[2,2,2,2,2],[0,0,0,0,0]],"B530":[[2,2,2,2,2],[0,0,0,0,0]],"B531":[[1,1,1,1,1],[0,0,0,0,0]],"B532":[[1,1,1,1,1],[0,0,0,0,0]],"B601":[[2,2,2,2,2],[0,0,0,0,0]],"B602":[[2,2,2,2,2],[0,0,0,0,0]],"B603":[[2,2,2,2,2],[0,0,0,0,0]],"B604":[[2,2,2,2,2],[0,0,0,0,0]],"B605":[[2,2,2,2,2],[0,0,0,0,0]],"B606":[[2,2,2,2,2],[0,0,0,0,0]],"B607":[[4,4,4,4,4],[0,0,0,0,0]],"B608":[[4,4,4,4,4],[0,0,0,0,0]],"B609":[[2,2,2,2,2],[0,0,0,0,0]],"B610":[[2,2,2,2,2],[0,0,0,0,0]],"B611":[[2,2,2,2,2],[0,0,0,0,0]],"B612":[[2,2,2,2,2],[0,0,0,0,0]],"B613":[[2,2,2,2,2],[0,0,0,0,0]],"B614":[[2,2,2,2,2],[0,0,0,0,0]],"B615":[[2,2,2,2,2],[0,0,0,0,0]],"B616":[[2,2,2,2,2],[0,0,0,0,0]],"B617":[[2,2,2,2,2],[0,0,0,0,0]],"B618":[[2,2,2,2,2],[0,0,0,0,0]],"B619":[[2,2,2,2,2],[0,0,0,0,0]],"B620":[[2,2,2,2,2],[0,0,0,0,0]],"B621":[[2,2,2,2,2],[0,0,0,0,0]],"B622":[[2,2,2,2,2],[0,0,0,0,0]],"B701":[[2,2,2,2,2],[0,0,0,0,0]],"B702":[[2,2,2,2,2],[0,0,0,0,0]],"B703":[[2,2,2,2,2],[0,0,0,0,0]],"B704":[[2,2,2,2,2],[0,0,0,0,0]],"B705":[[2,2,2,2,2],[0,0,0,0,0]],"B706":[[2,2,2,2,2],[0,0,0,0,0]],"B707":[[4,4,4,4,4],[0,0,0,0,0]],"B708":[[4,4,4,4,4],[0,0,0,0,0]],"B709":[[2,2,2,2,2],[0,0,0,0,0]],"B710":[[2,2,2,2,2],[0,0,0,0,0]],"B711":[[2,2,2,2,2],[0,0,0,0,0]],"B712":[[2,2,2,2,2],[0,0,0,0,0]],"B713":[[2,2,2,2,2],[0,0,0,0,0]],"B714":[[2,2,2,2,2],[0,0,0,0,0]],"B715":[[2,2,2,2,2],[0,0,0,0,0]],"B716":[[2,2,2,2,2],[0,0,0,0,0]],"B717":[[2,2,2,2,2],[0,0,0,0,0]],"B718":[[2,2,2,2,2],[0,0,0,0,0]],"B719":[[2,2,2,2,2],[0,0,0,0,0]],"B720":[[2,2,2,2,2],[0,0,0,0,0]],"B721":[[2,2,2,2,2],[0,0,0,0,0]],"B722":[[2,2,2,2,2],[0,0,0,0,0]],"B801":[[2,2,2,2,2],[0,0,0,0,0]],"B802":[[2,2,2,2,2],[0,0,0,0,0]],"B803":[[2,2,2,2,2],[0,0,0,0,0]],"B804":[[2,2,2,2,2],[0,0,0,0,0]],"B805":[[2,2,2,2,2],[0,0,0,0,0]],"B806":[[2,2,2,2,2],[0,0,0,0,0]],"B807":[[4,4,4,4,4],[0,0,0,0,0]],"B808":[[4,4,4,4,4],[0,0,0,0,0]],"B809":[[2,2,2,2,2],[0,0,0,0,0]],"B810":[[2,2,2,2,2],[0,0,0,0,0]],"B811":[[2,2,2,2,2],[0,0,0,0,0]],"B812":[[2,2,2,2,2],[0,0,0,0,0]],"B813":[[2,2,2,2,2],[0,0,0,0,0]],"B814":[[2,2,2,2,2],[0,0,0,0,0]],"B815":[[2,2,2,2,2],[0,0,0,0,0]],"B816":[[2,2,2,2,2],[0,0,0,0,0]],"B817":[[2,2,2,2,2],[0,0,0,0,0]],"B818":[[2,2,2,2,2],[0,0,0,0,0]],"B819":[[2,2,2,2,2],[0,0,0,0,0]],"B820":[[2,2,2,2,2],[0,0,0,0,0]],"B821":[[2,2,2,2,2],[0,0,0,0,0]],"B822":[[2,2,2,2,2],[0,0,0,0,0]]}$catalog$::jsonb) as r(room_no,quantities)
cross join generate_series(0,4) as item_index(i);

alter table public.checkout_furniture_ownership_reference enable row level security;
revoke all on public.checkout_furniture_ownership_reference from public,anon,authenticated;
grant select on public.checkout_furniture_ownership_reference to authenticated;
create policy "active checkout roles read furniture ownership reference"
on public.checkout_furniture_ownership_reference for select to authenticated
using(exists(select 1 from public.profiles p where p.id=(select auth.uid())
 and p.is_active and p.deleted_at is null
 and p.role::text in ('admin','management_viewer','maintenance_staff','cleaner')));

alter table public.checkout_defects add column work_scope text not null default 'maintenance'
 check(work_scope in ('maintenance','housekeeping','utmspace_reference','none'));

create function public.checkout_furniture_item(p_original_item text)
returns text language sql immutable security invoker set search_path='' as $$
 select case lower(btrim(regexp_replace(regexp_replace(replace(coalesce(p_original_item,''),chr(160),' '),'^\s*inventori\s*:\s*','','i'),'\s+',' ','g')))
  when 'divan' then 'Divan' when 'katil' then 'Divan' when 'katil divan' then 'Divan' when 'bed' then 'Divan'
  when 'tilam' then 'Mattress' when 'mattress' then 'Mattress'
  when 'kerusi' then 'Chair' when 'chair' then 'Chair'
  when 'almari' then 'Wardrobe' when 'almari pakaian' then 'Wardrobe' when 'wardrobe' then 'Wardrobe'
  when 'rak buku' then 'Bookshelf' when 'bookshelf' then 'Bookshelf'
  when 'meja' then 'Table' when 'table' then 'Table' end
$$;

create function public.checkout_furniture_ownership(p_block text,p_room text,p_original_item text,p_conflicting_details jsonb default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare item_name text:=public.checkout_furniture_item(p_original_item); room_number text;
 v_block_code text:=upper(btrim(regexp_replace(btrim(replace(coalesce(p_block,''),chr(160),' ')),'^block\s+','','i')));
 result jsonb; reference public.checkout_furniture_ownership_reference%rowtype; detail jsonb;
begin
 if item_name is null then return null;end if;
 room_number:=upper(regexp_replace(replace(coalesce(p_room,''),chr(160),' '),'[[:space:]-]+','','g'));
 if room_number ~ '^[0-9]{3}$' and v_block_code in ('A','B') then room_number:=v_block_code||room_number;end if;
 result:=jsonb_build_object('item',item_name,'roomNo',room_number,'status','unknown','label','Ownership not recorded',
  'klgQuantity',null,'utmspaceQuantity',null,'basis','inventory_reference','referenceVersion','2025-08');
 if p_conflicting_details is not null and jsonb_typeof(p_conflicting_details)<>'array' then
  result:=result||jsonb_build_object('needsOwnershipReview',true);
 else
  for detail in select value from jsonb_array_elements(coalesce(p_conflicting_details,'[]'::jsonb)) loop
   if public.checkout_furniture_item(detail->>'originalItem') is distinct from item_name then
    result:=result||jsonb_build_object('needsOwnershipReview',true);
   end if;
  end loop;
 end if;
 if v_block_code not in ('A','B') or room_number !~ '^[AB][0-9]{3}$' or left(room_number,1)<>v_block_code then return result;end if;
 select * into reference from public.checkout_furniture_ownership_reference r
 where r.block_code=v_block_code and r.room_no=room_number and r.item=item_name;
 if not found then return result;end if;
 result:=result||jsonb_build_object('klgQuantity',reference.klg_quantity,'utmspaceQuantity',reference.utmspace_quantity);
 if reference.klg_quantity>0 and reference.utmspace_quantity>0 then
  return result||jsonb_build_object('status','mixed','label','KLG & UTM SPACE');
 elsif reference.utmspace_quantity>0 then
  return result||jsonb_build_object('status','utmspace','label','Under UTM SPACE');
 elsif reference.klg_quantity>0 then
  return result||jsonb_build_object('status','klg','label','Under KLG');
 end if;
 return result;
end $$;

-- Verify native A/B structured owner slots against their exact generated finding.
-- A free-text claim about an owner is never sufficient evidence.
create function public.checkout_native_furniture_ownership(p_checklist jsonb,p_block text,p_room text,p_description text)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare i integer; o integer; entry jsonb; defect jsonb; detail text; expected text;
 item_name text; owner_name text; present_quantity integer; nonmissing_quantity integer; valid boolean;
 room_number text:=upper(regexp_replace(coalesce(p_room,''),'[[:space:]-]+','','g'));
begin
 if upper(coalesce(p_block,'')) not in ('A','B') or jsonb_typeof(p_checklist) is distinct from 'object'
  or p_checklist->>'b' is distinct from upper(p_block)
  or jsonb_typeof(p_checklist->'items') is distinct from 'array' or jsonb_array_length(p_checklist->'items')<>5 then return null;end if;
 if room_number ~ '^[0-9]{3}$' then room_number:=upper(p_block)||room_number;end if;
 if upper(regexp_replace(coalesce(p_checklist->>'room',''),'[[:space:]-]+','','g'))<>room_number then return null;end if;
 for i in 0..4 loop
  if jsonb_typeof(p_checklist->'items'->i) is distinct from 'array' or jsonb_array_length(p_checklist->'items'->i)<>2 then continue;end if;
  item_name:=(array['Divan','Mattress','Chair','Wardrobe','Bookshelf'])[i+1];
  for o in 0..1 loop
   entry:=p_checklist->'items'->i->o;
   if jsonb_typeof(entry) is distinct from 'object' or entry->'enabled' is distinct from 'true'::jsonb or entry->>'status' is distinct from 'defect'
    or jsonb_typeof(entry->'qty') not in ('number','string') or coalesce(entry->>'qty','') !~ '^[0-9]{1,4}$'
    or jsonb_typeof(entry->'defects') is distinct from 'array' or jsonb_array_length(entry->'defects') not between 1 and 100 then continue;end if;
   present_quantity:=(entry->>'qty')::integer;nonmissing_quantity:=0;detail:='';valid:=true;
   for defect in select value from jsonb_array_elements(entry->'defects') loop
    if defect->>'type' is null or defect->>'type' not in ('Broken','Missing','Other')
     or jsonb_typeof(defect->'qty') not in ('number','string') or coalesce(defect->>'qty','') !~ '^[0-9]{1,4}$'
     or (defect ? 'remark' and jsonb_typeof(defect->'remark') not in ('string','null'))
     or (defect->>'type'='Other' and length(btrim(coalesce(defect->>'remark','')))=0) then valid:=false;exit;end if;
    if (defect->>'qty')::integer<1 then valid:=false;exit;end if;
    if defect->>'type'<>'Missing' then nonmissing_quantity:=nonmissing_quantity+(defect->>'qty')::integer;end if;
    detail:=detail||case when detail='' then '' else '; ' end||(defect->>'type')||' · Qty '||(defect->>'qty')
     ||case when coalesce(defect->>'remark','')<>'' then ': '||(defect->>'remark') else '' end;
   end loop;
   if not valid or nonmissing_quantity>present_quantity then continue;end if;
   owner_name:=case when o=0 then 'KLGCR' else 'UTMSPACE' end;
   expected:=item_name||' · '||owner_name||' · '||detail;
   if btrim(p_description)=expected then
    return jsonb_build_object('item',item_name,'roomNo',room_number,'status',case when o=0 then 'klg' else 'utmspace' end,
     'label',case when o=0 then 'Under KLG' else 'Under UTM SPACE' end,
     'klgQuantity',case when o=0 then present_quantity else 0 end,'utmspaceQuantity',case when o=1 then present_quantity else 0 end,
     'basis','inspection_checklist','referenceVersion','inspection-checklist-v1','nativeKey','f-'||i||'-'||o);
   end if;
  end loop;
 end loop;
 return null;
end $$;

create function public.checkout_derive_defect_scope(p_block text,p_room text,p_description text,p_source text,p_metadata jsonb,p_checklist jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ownership jsonb; scope text:='maintenance';
begin
 if p_source='utmspace' and jsonb_typeof(p_metadata)='object' then
  ownership:=public.checkout_furniture_ownership(p_block,p_room,p_metadata->>'originalItem',p_metadata->'conflictingDetails');
 elsif p_source='second_inspection' then
  ownership:=public.checkout_native_furniture_ownership(p_checklist,p_block,p_room,p_description);
 end if;
 if public.checkout_is_cleaning_only_defect(p_description) then scope:='housekeeping';
 elsif p_description ~* '^\s*no defects?[.!]?\s*$' then scope:='none';
 elsif ownership->>'status'='utmspace' and not coalesce((ownership->>'needsOwnershipReview')::boolean,false)
  and coalesce(p_description,'') ~ '[^[:space:]]' then scope:='utmspace_reference';end if;
 return jsonb_build_object('work_scope',scope,'ownership_snapshot',ownership);
end $$;

create function public.set_checkout_defect_work_scope()
returns trigger language plpgsql security invoker set search_path='' as $$
declare room public.checkout_rooms%rowtype; block_code text; derived jsonb; metadata jsonb;
 trusted_editor boolean:=coalesce(public.is_admin(),false) or (auth.uid() is null and current_user in ('postgres','supabase_admin'));
begin
 if not trusted_editor then
  if tg_op='INSERT' and (new.source='utmspace' or (new.utmspace_pdf_source is not null and jsonb_typeof(new.utmspace_pdf_source)<>'null')) then
   raise exception 'Administrator access required for PDF defect provenance';
  elsif tg_op='UPDATE' and (new.checkout_room_id is distinct from old.checkout_room_id or new.source is distinct from old.source
   or new.utmspace_pdf_source is distinct from old.utmspace_pdf_source) then
   raise exception 'Administrator access required to change original defect provenance';
  end if;
 end if;
 select * into room from public.checkout_rooms r where r.id=new.checkout_room_id;
 if not found then raise exception 'Check-out room required for responsibility classification';end if;
 select b.code into block_code from public.blocks b where b.id=room.block_id;
 derived:=public.checkout_derive_defect_scope(block_code,room.room_no,new.description,new.source,new.utmspace_pdf_source,room.inspection_checklist);
 if not trusted_editor and tg_op='UPDATE' and (derived->>'work_scope' is distinct from old.work_scope or new.work_scope is distinct from old.work_scope) then
  raise exception 'Administrator access required to change defect responsibility';
 end if;
 new.work_scope:=derived->>'work_scope';
 metadata:=new.utmspace_pdf_source;
 if jsonb_typeof(metadata)='object' and (tg_op='INSERT' or new.work_scope='utmspace_reference' or metadata ? 'work_scope' or metadata ? 'ownership_snapshot') then
  metadata:=metadata||jsonb_build_object('work_scope',new.work_scope);
  if derived->'ownership_snapshot' is distinct from 'null'::jsonb then metadata:=metadata||jsonb_build_object('ownership_snapshot',derived->'ownership_snapshot');
  else metadata:=metadata-'ownership_snapshot';end if;
  new.utmspace_pdf_source:=metadata;
 elsif tg_op='INSERT' and derived->'ownership_snapshot' is distinct from 'null'::jsonb then
  new.utmspace_pdf_source:=jsonb_build_object('work_scope',new.work_scope,'ownership_snapshot',derived->'ownership_snapshot');
 end if;
 return new;
end $$;
create trigger set_checkout_defect_work_scope before insert or update of description,source,utmspace_pdf_source,checkout_room_id,work_scope
on public.checkout_defects for each row execute function public.set_checkout_defect_work_scope();

revoke all on function public.checkout_furniture_item(text),public.checkout_furniture_ownership(text,text,text,jsonb),
 public.checkout_native_furniture_ownership(jsonb,text,text,text),public.checkout_derive_defect_scope(text,text,text,text,jsonb,jsonb),
 public.set_checkout_defect_work_scope() from public,anon;
grant execute on function public.checkout_furniture_item(text),public.checkout_furniture_ownership(text,text,text,jsonb),
 public.checkout_native_furniture_ownership(jsonb,text,text,text),public.checkout_derive_defect_scope(text,text,text,text,jsonb,jsonb)
to authenticated;
