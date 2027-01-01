<?php

use App\Modules\Backup\Domain\CanonicalJson;

test('keys are sorted at every depth with no insignificant whitespace', function () {
    $value = [
        'b' => ['z' => 1, 'a' => ['y' => true, 'c' => null]],
        'a' => [['k' => 2, 'e' => 'x']],
    ];

    expect(CanonicalJson::encode($value))
        ->toBe('{"a":[{"e":"x","k":2}],"b":{"a":{"c":null,"y":true},"z":1}}');
});

test('keys sort by byte order, not by locale or natural order', function () {
    expect(CanonicalJson::encode(['b' => 1, 'B' => 2, 'a10' => 3, 'a2' => 4, '_' => 5]))
        ->toBe('{"B":2,"_":5,"a10":3,"a2":4,"b":1}');
});

test('UTF-8 and slashes are written unescaped', function () {
    expect(CanonicalJson::encode(['title' => 'Ghi chú/nhanh đã lưu 😀']))
        ->toBe('{"title":"Ghi chú/nhanh đã lưu 😀"}');
});

test('list order is kept as given', function () {
    expect(CanonicalJson::encode(['ids' => ['c', 'a', 'b'], 'rows' => [['n' => 3], ['n' => 1]]]))
        ->toBe('{"ids":["c","a","b"],"rows":[{"n":3},{"n":1}]}');
});

test('an object with numeric-string keys keeps its braces', function () {
    expect(CanonicalJson::encode(['10' => 'x', '2' => 'y']))->toBe('{"10":"x","2":"y"}');
});

test('the same data in any key order has the same SHA-256', function () {
    $first = ['notes' => [['id' => 'n1', 'title' => 'A', 'body' => 'B']], 'events' => [], 'notebooks' => [['name' => 'X', 'id' => 'b1']]];
    $second = ['notebooks' => [['id' => 'b1', 'name' => 'X']], 'events' => [], 'notes' => [['body' => 'B', 'title' => 'A', 'id' => 'n1']]];

    expect(CanonicalJson::sha256($first))
        ->toBe(CanonicalJson::sha256($second))
        ->toBe(hash('sha256', CanonicalJson::encode($first)))
        ->toMatch('/^[0-9a-f]{64}$/');
});

test('any change of a value changes the SHA-256', function () {
    $data = ['notes' => [['id' => 'n1', 'title' => 'A']]];
    $changed = ['notes' => [['id' => 'n1', 'title' => 'a']]];

    expect(CanonicalJson::sha256($data))->not->toBe(CanonicalJson::sha256($changed));
});

test('invalid UTF-8 cannot be encoded', function () {
    CanonicalJson::encode(['title' => "\xB1\x31"]);
})->throws(JsonException::class);
