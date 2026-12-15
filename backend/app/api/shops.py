"""Shop add-on endpoints. `dm_router` needs the DM of the campaign; `player_router` needs that player's membership
(or the DM previewing). Every route needs the Shop add-on switched on (for players: and enabled for them).

Player responses come from app.services.shops.shop_player (whitelisted fields: no DM notes, no unmet NPCs, no
hidden location, coins on hand only when the DM shows them). Players see only shops the DM made visible.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.models import NPC, Item, Location, Membership, Player, Shop, ShopTrade
from app.services import addons, money, notify, views
from app.services import shops as S

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)
KEY = S.KEY


def _commit(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _now() -> datetime:
    return datetime.now(UTC)


def _on(db: Session, cid: int, for_player: bool = False) -> None:
    campaign_or_404(db, cid)
    addons.enabled_addon(db, cid, KEY, for_player=for_player)


class Price(BaseModel):
    amount: float = Field(ge=0, le=10_000_000)
    currency: str = Field(default="gp", min_length=1, max_length=12)


class ShopIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=20_000)
    dm_notes: str = Field(default="", max_length=20_000)
    location_id: int | None = None
    employee_ids: list[int] = Field(default_factory=list, max_length=50)
    visible_to_players: bool = False
    show_coins: bool = False


class ShopPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=20_000)
    dm_notes: str | None = Field(default=None, max_length=20_000)
    location_id: int | None = None
    clear_location: bool = False
    employee_ids: list[int] | None = Field(default=None, max_length=50)
    visible_to_players: bool | None = None
    show_coins: bool | None = None


class StockIn(BaseModel):
    """A Library item (srd_key: SRD 5.2.1 or a content pack) or a User-created one (name)."""

    srd_key: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=200)
    description: str = Field(default="", max_length=20_000)
    quantity: int = Field(default=1, ge=1, le=100_000)
    price: Price | None = None  # default: the Library item's cost


class StockPatch(BaseModel):
    quantity: int | None = Field(default=None, ge=1, le=100_000)
    price: Price | None = None


class CoinsIn(BaseModel):
    coins: dict[str, int]


class BuyEntryIn(BaseModel):
    srd_key: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, max_length=200)
    price: Price
    note: str = Field(default="", max_length=500)


class BuyEntryPatch(BaseModel):
    price: Price | None = None
    note: str | None = Field(default=None, max_length=500)


class GenerateIn(BaseModel):
    shop_type: str = Field(max_length=40)
    wealth: str = Field(max_length=40)
    location_type: str = Field(max_length=40)
    max_rarity: str | None = Field(default=None, max_length=20)  # None: from the tables
    mix_packs: bool = False
    culture: str | None = Field(default=None, max_length=40)  # optional culture modifier
    culture_prices: bool = True  # the culture changes prices too (else only what is stocked)
    seed: int | None = None  # tests only


class GenLine(BaseModel):
    key: str = Field(max_length=200)
    quantity: int = Field(ge=1, le=100_000)


class StockBulkIn(BaseModel):
    """Put a generated inventory in stock. Prices come from the Compendium (never from the client)."""

    lines: list[GenLine] = Field(default_factory=list, max_length=200)
    replace: bool = False  # take the current stock out first
    coins: dict[str, int] | None = None  # set the coins on hand too
    culture: str | None = Field(default=None, max_length=40)  # price the items for this culture
    culture_prices: bool = True


class Pick(BaseModel):
    item_id: int
    quantity: int = Field(default=1, ge=1, le=100_000)


class Barter(BaseModel):
    """The barter screen: what goes in the Buy column (shop stock) and the Sell column (the character's items)."""

    buy: list[Pick] = Field(default_factory=list, max_length=200)
    sell: list[Pick] = Field(default_factory=list, max_length=200)

    def picks(self) -> tuple[list[tuple[int, int]], list[tuple[int, int]]]:
        return [(p.item_id, p.quantity) for p in self.buy], [(p.item_id, p.quantity) for p in self.sell]


class DmBarter(Barter):
    player_id: int | None = None  # None: the party fund


class TradeIn(DmBarter):
    """DM: make a trade now. prices: per-unit prices for things the buy list doesn't name (item id -> price)."""

    prices: dict[int, Price] = Field(default_factory=dict)
    settle: bool = True  # move the coins (off: an exception, only the items move)
    take_what_shop_has: bool = False


class RequestIn(Barter):
    note: str = Field(default="", max_length=2000)
    # The shop can't pay in full: take whatever it has on hand instead.
    take_what_shop_has: bool = False


class DecisionIn(BaseModel):
    settle: bool = True
    prices: dict[int, Price] = Field(default_factory=dict)  # sell lines' item id -> price per unit
    dm_note: str = Field(default="", max_length=2000)


# ---- Helpers -------------------------------------------------------------------------------------------------


def _dm_user_ids(db: Session, cid: int) -> list[int]:
    return list(db.scalars(select(Membership.user_id).where(Membership.campaign_id == cid, Membership.role == "dm")))


def _choices(db: Session, cid: int) -> dict:
    locs = db.scalars(select(Location).where(Location.campaign_id == cid).order_by(Location.name))
    npcs = db.scalars(select(NPC).where(NPC.campaign_id == cid).order_by(NPC.name))
    players = db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name))
    return {
        "locations": [{"id": x.id, "name": x.name} for x in locs],
        "npcs": [{"id": x.id, "name": x.name} for x in npcs],
        "players": [{"id": x.id, "name": x.name} for x in players],
        "currencies": [views.currency_out(c) for c in money.currencies(db, cid).values()],
    }


def _trades(db: Session, cid: int, shop_id: int | None = None, player_id: int | None = None) -> list[dict]:
    q = select(ShopTrade).where(ShopTrade.campaign_id == cid)
    if shop_id is not None:
        q = q.where(ShopTrade.shop_id == shop_id)
    if player_id is not None:
        q = q.where(ShopTrade.player_id == player_id)
    rows = list(db.scalars(q.order_by(ShopTrade.id.desc()).limit(300)))
    shops = {s.id: s for s in db.scalars(select(Shop).where(Shop.id.in_({t.shop_id for t in rows})))}
    return [S.trade_out(db, cid, t, shops.get(t.shop_id)) for t in rows]


def _buy_entry(db: Session, cid: int, body: BuyEntryIn) -> dict:
    from app.api.dm import srd_item_fields

    if body.srd_key:
        name, key = srd_item_fields(body.srd_key)["name"], body.srd_key
    elif body.name and body.name.strip():
        name, key = body.name.strip(), None
    else:
        raise HTTPException(422, "Pick a Library item or type a name")
    return {
        "id": S.new_entry_id(),
        "name": name,
        "srd_key": key,
        "price_cp": S.to_cp(db, cid, body.price.amount, body.price.currency),
        "note": body.note.strip(),
    }


def _shop_view(db: Session, s: Shop) -> dict:
    d = S.shop_dm(db, s)
    d["trades"] = _trades(db, s.campaign_id, shop_id=s.id)
    return d


# ---- DM: shops -----------------------------------------------------------------------------------------------


@dm_router.get(f"/addons/{KEY}")
def dm_shops(cid: int, db: Session = DB):
    _on(db, cid)
    a = addons.get_addon(db, cid, KEY)
    rows = db.scalars(select(Shop).where(Shop.campaign_id == cid).order_by(Shop.name, Shop.id))
    pending = [t for t in _trades(db, cid) if t["status"] == "pending"]
    return {
        "title": ((a.settings or {}).get("title") if a else None) or "Shops",
        "shops": [S.shop_dm(db, s, full=False) for s in rows],
        "pending": pending,
        "choices": _choices(db, cid),
    }


@dm_router.post("/shops", status_code=201)
def create_shop(cid: int, body: ShopIn, db: Session = DB):
    _on(db, cid)
    S.check_location(db, cid, body.location_id)
    s = Shop(
        campaign_id=cid,
        name=body.name.strip(),
        description=body.description,
        dm_notes=body.dm_notes,
        location_id=body.location_id,
        employee_ids=S.check_employees(db, cid, body.employee_ids),
        visible_to_players=body.visible_to_players,
        show_coins=body.show_coins,
        buy_list=[],
    )
    db.add(s)
    db.flush()
    S.stock_container(db, s)
    _commit(db)
    return _shop_view(db, s)


@dm_router.get("/shops/{sid}")
def get_shop(cid: int, sid: int, db: Session = DB):
    _on(db, cid)
    return _shop_view(db, S.shop_or_404(db, cid, sid))


@dm_router.patch("/shops/{sid}")
def patch_shop(cid: int, sid: int, body: ShopPatch, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    if body.name is not None:
        s.name = body.name.strip()
        S.stock_container(db, s).name = s.name
    for f in ("description", "dm_notes", "visible_to_players", "show_coins"):
        v = getattr(body, f)
        if v is not None:
            setattr(s, f, v)
    if body.clear_location:
        s.location_id = None
    elif body.location_id is not None:
        S.check_location(db, cid, body.location_id)
        s.location_id = body.location_id
    if body.employee_ids is not None:
        s.employee_ids = S.check_employees(db, cid, body.employee_ids)
    _commit(db)
    return _shop_view(db, s)


@dm_router.delete("/shops/{sid}", status_code=204)
def delete_shop(cid: int, sid: int, db: Session = DB):
    _on(db, cid)
    S.delete_shop(db, S.shop_or_404(db, cid, sid))
    _commit(db)


# ---- DM: stock -----------------------------------------------------------------------------------------------


@dm_router.post("/shops/{sid}/stock", status_code=201)
def add_stock(cid: int, sid: int, body: StockIn, db: Session = DB):
    from app.api.dm import srd_item_fields

    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    box = S.stock_container(db, s)
    if body.srd_key:
        fields = srd_item_fields(body.srd_key)
    elif body.name and body.name.strip():
        fields = {"name": body.name.strip(), "description": body.description, "source": "custom", "value_cp": 0}
    else:
        raise HTTPException(422, "Pick a Library item or type a name")
    if body.price is not None:
        fields["value_cp"] = S.to_cp(db, cid, body.price.amount, body.price.currency)
    # The same Library item at the same price stacks.
    same = next(
        (
            i
            for i in S.stock_items(db, s)
            if i.name == fields["name"] and i.srd_key == fields.get("srd_key") and i.value_cp == fields["value_cp"]
        ),
        None,
    )
    if same is not None:
        same.quantity += body.quantity
        it = same
        db.flush()
        money._log(
            db,
            cid,
            kind="item",
            item_id=it.id,
            item_name=it.name,
            amount=body.quantity,
            from_ref="world",
            to_ref=S.coins_ref(s),
            from_label="World",
            to_label=s.name,
            reason="Shop restocked",
        )
    else:
        it = Item(campaign_id=cid, quantity=body.quantity, container_id=box.id, **fields)
        db.add(it)
        db.flush()
        money._log(
            db,
            cid,
            kind="item",
            item_id=it.id,
            item_name=it.name,
            amount=it.quantity,
            from_ref="world",
            to_ref=S.coins_ref(s),
            from_label="World",
            to_label=s.name,
            reason="Shop stock added",
        )
    _commit(db)
    return _shop_view(db, s)


@dm_router.patch("/shops/{sid}/stock/{item_id}")
def edit_stock(cid: int, sid: int, item_id: int, body: StockPatch, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    it = S.stock_item(db, s, item_id)
    if body.price is not None:
        it.value_cp = S.to_cp(db, cid, body.price.amount, body.price.currency)
    if body.quantity is not None and body.quantity != it.quantity:
        diff = body.quantity - it.quantity
        money._log(
            db,
            cid,
            kind="item",
            item_id=it.id,
            item_name=it.name,
            amount=abs(diff),
            from_ref="world" if diff > 0 else S.coins_ref(s),
            to_ref=S.coins_ref(s) if diff > 0 else "world",
            from_label="World" if diff > 0 else s.name,
            to_label=s.name if diff > 0 else "World",
            reason="Shop stock changed",
        )
        it.quantity = body.quantity
    _commit(db)
    return _shop_view(db, s)


@dm_router.delete("/shops/{sid}/stock/{item_id}")
def remove_stock(cid: int, sid: int, item_id: int, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    it = S.stock_item(db, s, item_id)
    money._log(
        db,
        cid,
        kind="item",
        item_id=it.id,
        item_name=it.name,
        amount=it.quantity,
        from_ref=S.coins_ref(s),
        to_ref="world",
        from_label=s.name,
        to_label="World",
        reason="Removed from shop stock",
    )
    db.delete(it)
    _commit(db)
    return _shop_view(db, s)


@dm_router.put("/shops/{sid}/coins")
def set_coins(cid: int, sid: int, body: CoinsIn, db: Session = DB):
    """Set the shop's coins on hand. The difference is logged as coins arriving from (or leaving to) outside."""
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    S.stock_container(db, s)
    ref = S.coins_ref(s)
    have = money.balances(db, cid, ref)
    known = money.currencies(db, cid)
    add, take = {}, {}
    for a, n in body.coins.items():
        if a not in known:
            raise HTTPException(422, f"Unknown currency {a!r}")
        if n < 0:
            raise HTTPException(422, "Coins can't be negative")
        diff = n - have.get(a, 0)
        if diff > 0:
            add[a] = diff
        elif diff < 0:
            take[a] = -diff
    try:
        if add:
            money.transfer_coins(db, cid, "world", ref, add, reason="Shop coins set by the DM")
        if take:
            money.transfer_coins(db, cid, ref, "world", take, reason="Shop coins set by the DM", allow_change=False)
    except money.MoneyError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return _shop_view(db, s)


# ---- DM: inventory generator -------------------------------------------------------------------------------


@dm_router.get(f"/addons/{KEY}/generator")
def generator_options(cid: int, db: Session = DB):
    _on(db, cid)
    return S.generator_options()


@dm_router.post("/shops/{sid}/generate")
def generate(cid: int, sid: int, body: GenerateIn, db: Session = DB):
    """A generated inventory to look over (nothing is stocked until the DM keeps it)."""
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    out = S.generate(
        db,
        cid,
        shop_type=body.shop_type,
        wealth=body.wealth,
        location_type=body.location_type,
        max_rarity=body.max_rarity,
        mix_packs=body.mix_packs,
        culture=body.culture,
        culture_prices=body.culture_prices,
        seed=body.seed,
    )
    s.generator = body.model_dump(exclude={"seed"})
    _commit(db)
    return out


@dm_router.post("/shops/{sid}/stock/bulk")
def stock_bulk(cid: int, sid: int, body: StockBulkIn, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    if body.replace:
        for it in S.stock_items(db, s):
            money._log(
                db,
                cid,
                kind="item",
                item_id=it.id,
                item_name=it.name,
                amount=it.quantity,
                from_ref=S.coins_ref(s),
                to_ref="world",
                from_label=s.name,
                to_label="World",
                reason="Stock replaced",
            )
            db.delete(it)
        db.flush()
    S.stock_from_keys(
        db, s, [(ln.key, ln.quantity) for ln in body.lines], "Generated shop stock", body.culture, body.culture_prices
    )
    _commit(db)
    if body.coins is not None:
        return set_coins(cid, sid, CoinsIn(coins=body.coins), db)
    return _shop_view(db, s)


# ---- DM: buy list --------------------------------------------------------------------------------------------


@dm_router.post("/shops/{sid}/buy-list", status_code=201)
def add_buy_entry(cid: int, sid: int, body: BuyEntryIn, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    s.buy_list = [*(s.buy_list or []), _buy_entry(db, cid, body)]
    _commit(db)
    return _shop_view(db, s)


@dm_router.patch("/shops/{sid}/buy-list/{eid}")
def edit_buy_entry(cid: int, sid: int, eid: str, body: BuyEntryPatch, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    rows = [dict(e) for e in (s.buy_list or [])]
    e = next((e for e in rows if e["id"] == eid), None)
    if e is None:
        raise HTTPException(404, "Not on the buy list")
    if body.price is not None:
        e["price_cp"] = S.to_cp(db, cid, body.price.amount, body.price.currency)
    if body.note is not None:
        e["note"] = body.note.strip()
    s.buy_list = rows
    _commit(db)
    return _shop_view(db, s)


@dm_router.delete("/shops/{sid}/buy-list/{eid}")
def remove_buy_entry(cid: int, sid: int, eid: str, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    s.buy_list = [e for e in (s.buy_list or []) if e["id"] != eid]
    _commit(db)
    return _shop_view(db, s)


# ---- DM: trades ----------------------------------------------------------------------------------------------


def _sellable(db: Session, s: Shop, player_id: int | None) -> list[dict]:
    cid = s.campaign_id
    out = []
    for i in S.holder_items(db, cid, player_id):
        offer = S.buy_price_for(s, i)
        out.append(
            {
                "id": i.id,
                "name": i.name,
                "type": i.type,
                "quantity": i.quantity,
                "offer_cp": offer,
                "offer": S.price_label(db, cid, offer),
            }
        )
    return out


def _set_prices(db: Session, cid: int, lines: list[dict], prices: dict[int, Price]) -> list[dict]:
    out = []
    for ln in lines:
        ln = dict(ln)
        if ln["side"] == "sell" and ln["item_id"] in prices:
            p = prices[ln["item_id"]]
            ln["unit_price_cp"] = S.to_cp(db, cid, p.amount, p.currency)
        out.append(ln)
    return out


@dm_router.get("/shops/{sid}/sellable")
def dm_sellable(cid: int, sid: int, player_id: int | None = None, db: Session = DB):
    """A character's (or, with no player_id, the party fund's) items, with what this shop would pay for each."""
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    if player_id is not None:
        S.player_or_404(db, cid, player_id)
    return _sellable(db, s, player_id)


@dm_router.post("/shops/{sid}/quote")
def dm_quote(cid: int, sid: int, body: DmBarter, db: Session = DB):
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    if body.player_id is not None:
        S.player_or_404(db, cid, body.player_id)
    return S.quote(db, s, body.player_id, S.build_lines(db, s, body.player_id, *body.picks()))


@dm_router.post("/shops/{sid}/trades", status_code=201)
def dm_trade(cid: int, sid: int, body: TradeIn, db: Session = DB):
    """The DM's barter screen: the trade goes through at once."""
    _on(db, cid)
    s = S.shop_or_404(db, cid, sid)
    if body.player_id is not None:
        S.player_or_404(db, cid, body.player_id)
    lines = _set_prices(db, cid, S.build_lines(db, s, body.player_id, *body.picks()), body.prices)
    t = ShopTrade(
        campaign_id=cid,
        shop_id=s.id,
        player_id=body.player_id,
        lines=lines,
        cap_to_shop=body.take_what_shop_has,
        decided_at=_now(),
    )
    db.add(t)
    try:
        S.carry_out(db, s, t, body.settle)
    except HTTPException:
        db.rollback()
        raise
    _commit(db)
    return _shop_view(db, s)


def _pending(db: Session, cid: int, tid: int) -> tuple[Shop, ShopTrade]:
    t = db.get(ShopTrade, tid)
    if t is None or t.campaign_id != cid:
        raise HTTPException(404, "Trade not found")
    if t.status != "pending":
        raise HTTPException(409, "That order has already been answered")
    return S.shop_or_404(db, cid, t.shop_id), t


def _tell(db: Session, cid: int, t: ShopTrade, s: Shop, what: str) -> None:
    if t.player_id:
        notify.to_players(db, cid, [t.player_id], "addon", f"The DM {what} your order at {s.name}.", f"addons/{KEY}")


@dm_router.post("/shop-trades/{tid}/approve")
def approve(cid: int, tid: int, body: DecisionIn, db: Session = DB):
    _on(db, cid)
    s, t = _pending(db, cid, tid)
    t.lines = _set_prices(db, cid, t.lines, body.prices)
    t.dm_note, t.decided_at = body.dm_note.strip(), _now()
    try:
        S.carry_out(db, s, t, body.settle)
    except HTTPException:
        db.rollback()
        raise
    _tell(db, cid, t, s, "approved")
    _commit(db)
    return S.trade_out(db, cid, t)


@dm_router.post("/shop-trades/{tid}/reject")
def reject(cid: int, tid: int, body: DecisionIn, db: Session = DB):
    _on(db, cid)
    s, t = _pending(db, cid, tid)
    t.status, t.dm_note, t.decided_at = "rejected", body.dm_note.strip(), _now()
    _tell(db, cid, t, s, "turned down")
    _commit(db)
    return S.trade_out(db, cid, t)


@dm_router.delete("/shop-trades/{tid}", status_code=204)
def delete_trade(cid: int, tid: int, db: Session = DB):
    _on(db, cid)
    t = db.get(ShopTrade, tid)
    if t is None or t.campaign_id != cid:
        raise HTTPException(404, "Trade not found")
    if t.status == "pending":
        raise HTTPException(409, "Answer the order first")
    db.delete(t)
    _commit(db)


# ---- Players -------------------------------------------------------------------------------------------------


def _visible_shop(db: Session, cid: int, sid: int) -> Shop:
    s = S.shop_or_404(db, cid, sid)
    if not s.visible_to_players:
        raise HTTPException(404, "Shop not found")
    return s


@player_router.get(f"/addons/{KEY}")
def player_shops(cid: int, pid: int, db: Session = DB):
    _on(db, cid, for_player=True)
    a = addons.get_addon(db, cid, KEY)
    rows = db.scalars(
        select(Shop).where(Shop.campaign_id == cid, Shop.visible_to_players.is_(True)).order_by(Shop.name, Shop.id)
    )
    return {
        "title": ((a.settings or {}).get("title") if a else None) or "Shops",
        "shops": [S.shop_player(db, s, full=False) for s in rows],
        "trades": [{k: v for k, v in t.items() if k != "live"} for t in _trades(db, cid, player_id=pid)],
    }


@player_router.get("/shops/{sid}")
def player_shop(cid: int, pid: int, sid: int, db: Session = DB):
    _on(db, cid, for_player=True)
    s = _visible_shop(db, cid, sid)
    d = S.shop_player(db, s)
    d["trades"] = [{k: v for k, v in t.items() if k != "live"} for t in _trades(db, cid, shop_id=s.id, player_id=pid)]
    d["my_items"] = _sellable(db, s, pid)
    d["wallet"] = S.price_label(db, cid, S.spendable_cp(db, cid, f"creature:{pid}")) or "Nothing"
    return d


@player_router.post("/shops/{sid}/quote")
def player_quote(cid: int, pid: int, sid: int, body: Barter, db: Session = DB):
    _on(db, cid, for_player=True)
    s = _visible_shop(db, cid, sid)
    # The merchant says so when they can't pay for everything (and what they could pay), even if the DM keeps
    # the exact coins on hand hidden.
    return S.quote(db, s, pid, S.build_lines(db, s, pid, *body.picks()))


@player_router.post("/shops/{sid}/requests", status_code=201)
def player_request(cid: int, pid: int, sid: int, body: RequestIn, request: Request, db: Session = DB):
    """Place an order. It is sent even if the character can't afford it: the DM sees it flagged and decides."""
    _on(db, cid, for_player=True)
    s = _visible_shop(db, cid, sid)
    p = S.player_or_404(db, cid, pid)
    lines = S.build_lines(db, s, pid, *body.picks())
    q = S.quote(db, s, pid, lines)
    t = ShopTrade(
        campaign_id=cid,
        shop_id=s.id,
        player_id=pid,
        requested_by_player=True,
        lines=lines,
        net_cp=S.net_of(lines),
        short_cp=q["short_cp"],
        note=body.note.strip(),
        cap_to_shop=body.take_what_shop_has and not q["shop_can_pay"],
    )
    db.add(t)
    me = getattr(request.state, "user", None)
    dms = [u for u in _dm_user_ids(db, cid) if not me or u != me.id]
    flag = f" NOT ENOUGH MONEY: short {q['short']}." if q["short_cp"] else ""
    notify.to_users(
        db,
        dms,
        cid,
        "addon",
        f"{p.name} placed an order at {s.name} ({q['total']}).{flag}",
        f"/c/{cid}/dm/addons/{KEY}",
    )
    _commit(db)
    return S.trade_out(db, cid, t)


@player_router.post("/shop-trades/{tid}/cancel")
def player_cancel(cid: int, pid: int, tid: int, db: Session = DB):
    _on(db, cid, for_player=True)
    t = db.get(ShopTrade, tid)
    if t is None or t.campaign_id != cid or t.player_id != pid:
        raise HTTPException(404, "Trade not found")
    if t.status != "pending":
        raise HTTPException(409, "That order has already been answered")
    t.status, t.decided_at = "cancelled", _now()
    _commit(db)
    return S.trade_out(db, cid, t)
