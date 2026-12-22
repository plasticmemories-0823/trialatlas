# Can a route lookup pass by memorizing rooms?

Generate three paraphrases for each of eight fictional halls. Alternate east and west exits. A toy agent memorizes the room's exit and defaults to east for unknown rooms. First hold out one wording in every room. Then hold out every wording from the final four rooms.

The wording split scored 8/8 with 8 rooms shared across training and validation. The room split scored 6/12 with 0 shared rooms.

The two splits ask different questions. New phrasing in a known hall can be a valid deployment target. To claim transfer to unseen halls, group all variants of each source before splitting and check the overlap explicitly.
