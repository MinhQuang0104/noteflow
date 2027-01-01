<?php

use App\Modules\Notes\Domain\NoteLabel;

test('the label is the trimmed title when the title has a non-whitespace character', function () {
    expect(NoteLabel::for('  Kế hoạch tuần  ', 'Dòng body'))->toBe('Kế hoạch tuần')
        ->and(NoteLabel::for('Tiêu đề', ''))->toBe('Tiêu đề')
        ->and(NoteLabel::for("\tÝ tưởng\n", "\n\nKhông dùng"))->toBe('Ý tưởng');
});

test('a whitespace-only title falls back to the first body line with a non-whitespace character, trimmed', function () {
    expect(NoteLabel::for('', 'Mua sữa'))->toBe('Mua sữa')
        ->and(NoteLabel::for('   ', "  Gọi cho mẹ  \nDòng hai"))->toBe('Gọi cho mẹ')
        ->and(NoteLabel::for("\t \u{00A0}", "Dòng đầu\nDòng hai"))->toBe('Dòng đầu');
});

test('leading blank body lines are skipped, with LF, CRLF and CR line breaks', function () {
    expect(NoteLabel::for('', "\n\n   \n  Dòng thật  \nSau"))->toBe('Dòng thật')
        ->and(NoteLabel::for('', "\r\n \t\r\nCRLF line\r\nnext"))->toBe('CRLF line')
        ->and(NoteLabel::for(' ', "\r\rCR line\rnext"))->toBe('CR line');
});

test('a note with no non-whitespace text is labelled Không tiêu đề', function () {
    expect(NoteLabel::for('', ''))->toBe('Không tiêu đề')
        ->and(NoteLabel::for('   ', "\n \r\n\t\n"))->toBe('Không tiêu đề')
        ->and(NoteLabel::FALLBACK)->toBe('Không tiêu đề');
});

// The same table is in frontend/src/stores/__tests__/noteDrafts.spec.ts: the client and the server agree on a blank note.
test('a character alone is blank or text', function (string $character, bool $blank) {
    expect(NoteLabel::hasText($character))->toBe(! $blank)
        ->and(NoteLabel::hasText(" {$character}\n"))->toBe(! $blank);
})->with([
    'U+0009 tab' => ["\u{0009}", true],
    'U+000A line feed' => ["\u{000A}", true],
    'U+000B vertical tab' => ["\u{000B}", true],
    'U+000C form feed' => ["\u{000C}", true],
    'U+000D carriage return' => ["\u{000D}", true],
    'U+0020 space' => ["\u{0020}", true],
    'U+0085 next line' => ["\u{0085}", true],
    'U+00A0 no-break space' => ["\u{00A0}", true],
    'U+1680 ogham space' => ["\u{1680}", true],
    'U+180E mongolian vowel separator' => ["\u{180E}", true],
    'U+2003 em space' => ["\u{2003}", true],
    'U+2028 line separator' => ["\u{2028}", true],
    'U+2029 paragraph separator' => ["\u{2029}", true],
    'U+202F narrow no-break space' => ["\u{202F}", true],
    'U+3000 ideographic space' => ["\u{3000}", true],
    'U+200B zero width space' => ["\u{200B}", false],
    'U+FEFF byte order mark' => ["\u{FEFF}", false],
    'a letter' => ['a', false],
]);

test('the label never changes the title or body it is derived from', function () {
    $title = '   ';
    $body = "\nNội dung\n";

    expect(NoteLabel::for($title, $body))->toBe('Nội dung')
        ->and($title)->toBe('   ')
        ->and($body)->toBe("\nNội dung\n");
});
