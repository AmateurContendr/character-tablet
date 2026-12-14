from app.domain import combat as cb


def test_temp_hp_absorbs_first_srd_example():
    # SRD 5.1 › Temporary Hit Points: "if you have 5 temporary hit points and take 7 damage, you lose the temporary
    # hit points and then take 2 damage."
    s = cb.HpState(max_hp=20, current_hp=20, temp_hp=5)
    r = cb.apply_damage(s, 7)
    assert (r.temp_absorbed, r.hp_lost, s.temp_hp, s.current_hp) == (5, 2, 0, 18)


def test_healing_capped_srd_example():
    # SRD 5.1 › Healing: ranger at 14 of 20 receives 8 healing and "regains 6 hit points ... not 8".
    s = cb.HpState(max_hp=20, current_hp=14)
    assert cb.apply_healing(s, 8) == 6 and s.current_hp == 20


def test_instant_death_srd_example():
    # SRD 5.1 › Instant Death: max 12, current 6, takes 18 -> 12 remains, equal to max -> dies.
    s = cb.HpState(max_hp=12, current_hp=6)
    r = cb.apply_damage(s, 18)
    assert r.dropped_to_zero and r.instant_death and s.current_hp == 0


def test_drop_to_zero_falls_unconscious_and_healing_wakes():
    s = cb.HpState(max_hp=12, current_hp=6, concentrating_on="Bless")
    r = cb.apply_damage(s, 10)
    assert r.dropped_to_zero and not r.instant_death
    assert "Unconscious" in s.conditions
    assert s.concentrating_on is None and r.concentration_lost
    cb.apply_healing(s, 3)
    assert "Unconscious" not in s.conditions and s.current_hp == 3


def test_npcs_do_not_get_unconscious_condition_automatically():
    s = cb.HpState(max_hp=7, current_hp=7, is_player=False)
    cb.apply_damage(s, 9)
    assert s.current_hp == 0 and s.conditions == []


def test_concentration_check_dc_on_damage():
    s = cb.HpState(max_hp=40, current_hp=40, concentrating_on="Hold Person")
    assert cb.apply_damage(s, 6).concentration_dc == 10
    assert cb.apply_damage(s, 26).concentration_dc == 13
    assert s.concentrating_on == "Hold Person"


def test_temp_hp_do_not_stack():
    s = cb.HpState(max_hp=10, current_hp=10, temp_hp=10)
    assert cb.grant_temp_hp(s, 12) == 12
    assert cb.grant_temp_hp(s, 5) == 12
    assert cb.grant_temp_hp(s, 5, keep_higher=False) == 5


def test_conditions_validated_and_incapacitation_ends_concentration():
    s = cb.HpState(max_hp=10, current_hp=10, concentrating_on="Fly")
    cb.set_conditions(s, add=["Prone"])
    assert s.concentrating_on == "Fly"
    cb.set_conditions(s, add=["Stunned"])
    assert s.concentrating_on is None
    try:
        cb.set_conditions(s, add=["Sleepy"])
    except ValueError:
        pass
    else:
        raise AssertionError("unknown condition accepted")


def test_initiative_order_and_turns():
    order = cb.initiative_order(
        [
            cb.InitiativeEntry(1, 12),
            cb.InitiativeEntry(2, 18),
            cb.InitiativeEntry(3, None),
            cb.InitiativeEntry(4, 12, tiebreak=1),
        ]
    )
    assert order == [2, 4, 1, 3]
    assert cb.advance(0, 1, 3) == (1, 1)
    assert cb.advance(2, 1, 3) == (0, 2)
    assert cb.advance(0, 2, 3, -1) == (2, 1)
    assert cb.advance(0, 1, 3, -1) == (0, 1)
