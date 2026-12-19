"""Edge cases for the file map: every way a call can be found, resolved, or deliberately left unresolved."""

import os
import os.path as osp
import json as j, sys
from collections import OrderedDict as OD
from . import sibling
from ..pkg import thing as other
from typing import *

open = print  # a module variable that shadows a builtin

if sys.version_info >= (3, 11):
    def conditional() -> None: ...
else:
    def conditional() -> None: ...


def helper(x):
    return len(x)


def uses_everything(callback, items, *args, key=None, **kwargs) -> list[int]:
    helper(items)  # MARK:local
    callback()  # MARK:parameter
    os.path.join("a", "b")  # MARK:dotted-module
    osp.exists("a")  # MARK:aliased-module
    j.dumps({})  # MARK:aliased-module-2
    OD()  # MARK:aliased-from
    sibling.run()  # MARK:relative-module
    other()  # MARK:relative-alias
    open("x")  # MARK:shadowed-builtin
    print("hi")  # MARK:builtin
    conditional()  # MARK:def-in-if
    later()  # MARK:defined-below
    (lambda: helper(1))()  # MARK:lambda

    def inner():
        return helper(2)  # MARK:in-nested

    inner()  # MARK:nested-def
    items.append(1)  # MARK:attribute-on-parameter
    return []


def later():
    pass


class Base: ...


@decorate(helper)  # MARK:class-decorator
class Thing(Base, metaclass=type):
    """A class."""

    attr = helper([])  # MARK:class-body

    def method(self):
        self.other_method()  # MARK:self-method
        self.missing()  # MARK:self-missing
        Thing.static()  # MARK:class-method
        return super().method()  # MARK:super

    def other_method(self): ...

    @staticmethod
    def static(): ...

    async def run(self):
        await self.method()  # MARK:awaited
        await asyncio.sleep(0)  # MARK:awaited-unknown
        return [helper(i) for i in range(3)]  # MARK:comprehension


def shadowing(os):
    return os.getcwd()  # MARK:parameter-named-like-import


main_result = uses_everything(print, [])  # MARK:module-level
