"""Flowchart cases: every kind of control flow the analyzer draws. Valid on Python 3.10 (no except*, no PEP 695)."""


def straight_line(a, b):
    """A docstring is not a step."""
    total = a + b
    total *= 2
    print(total)
    return total


def if_elif_else(n):
    if n < 0:
        sign = "negative"
    elif n == 0:
        sign = "zero"
    else:
        sign = "positive"
    return sign


def if_without_else(items):
    if not items:
        return None
    first = items[0]
    return first


def for_with_break_continue_else(items):
    for item in items:
        if item is None:
            continue
        if item == "stop":
            break
        print(item)
    else:
        print("no stop")
    return "done"


def while_with_else(n):
    while n > 0:
        n -= 1
    else:
        print("finished")


def try_everything(path):
    try:
        data = open(path).read()
    except FileNotFoundError:
        data = ""
    except (PermissionError, IsADirectoryError) as error:
        raise RuntimeError(path) from error
    except:
        raise
    else:
        print("read", len(data))
    finally:
        print("cleanup")
    return data


async def async_things(client, urls):
    async with client.session() as session, client.lock():
        async for url in session.stream(urls):
            await session.fetch(url)
    result = await client.close()
    return result


def match_with_cases(command):
    match command.split():
        case ["go", direction]:
            move(direction)
        case ["stop"] | ["halt"]:
            stop()
        case [name, *rest] if rest:
            print(name, rest)
        case _:
            print("unknown")


def match_without_wildcard(value):
    match value:
        case 1:
            return "one"
        case 2:
            return "two"
    return "other"


def nested_definitions():
    def helper():
        return 1

    class Local:
        pass

    return helper() + len([Local()])


def unreachable_after_return():
    return 1
    print("never runs")


def many_statements():
    a = 1
    b = 2
    c = 3
    d = 4
    e = 5
    f = 6
    return a + b + c + d + e + f


def long_and_multiline_labels():
    message = "a very long string that goes on and on past the eighty character limit for labels in a box"
    config = {
        "name": "pyflow",
        "version": 1,
    }
    return message, config


class Holder:
    def method(self):
        if self:
            return True
        return False
