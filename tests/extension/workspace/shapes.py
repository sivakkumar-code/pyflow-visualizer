class Shape:
    def area(self):
        return 0

    def describe(self):
        return f"area {self.area()}"


def total(shapes):
    return sum(s.area() for s in shapes)
