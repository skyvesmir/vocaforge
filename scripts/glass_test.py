"""Shared checks for the local React tester. All state lives in a new profile."""
from urllib.parse import urlsplit

from playwright.sync_api import expect

PROXY = {'server': 'http://127.0.0.1:9', 'bypass': 'localhost,127.0.0.1,[::1]'}
SOFTWARE = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']


def local_origin(parser, url):
    try:
        origin = urlsplit(url)
        if (origin.scheme == 'http' and origin.hostname in {'127.0.0.1', 'localhost', '::1'}
                and origin.port and origin.username is None and origin.password is None):
            return origin[:2]
    except ValueError as error:
        parser.error(f'invalid --url: {error}')
    parser.error('--url must specify a loopback HTTP URL and port')


def isolate(page, origin):
    errors, resources = [], set()

    def restrict(route):
        target = urlsplit(route.request.url)
        if target[:2] == origin:
            route.continue_()
        else:
            errors.append(f'blocked external request to {target.hostname}')
            route.abort()

    def dismiss(dialog):
        errors.append(f'unexpected native {dialog.type}: {dialog.message}')
        dialog.dismiss()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda socket: socket.close())
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', dismiss)
    page.on('response', lambda response: resources.add(urlsplit(response.url).path) if response.ok else None)
    return errors, resources


def check_bundle(resources):
    # The kit and its control runtime now ship together as a single IIFE.
    assert {'/static/glass.js', '/static/glass.css'} <= resources, resources
    assert not any('/glass-chunks/' in path for path in resources), resources


def close_hint(page):
    for button in page.locator('.vf-karo-close:visible').all():
        button.click()


def nav(page, route):
    tab = page.get_by_role('navigation').get_by_role('tab').filter(has=page.locator(f'[data-nav="{route}"]'))
    tab.click()
    expect(tab).to_have_attribute('aria-selected', 'true')
    expect(page.get_by_role('tab', selected=True)).to_have_count(1)
    close_hint(page)


def deck(page, name):
    return page.get_by_role('radiogroup', name='デッキ').get_by_role('radio', name=name, exact=True)


def open_settings(page, section):
    item = page.locator(f'[data-sec="{section}"]')
    trigger = item.locator('[data-slot="accordion-trigger"]')
    if trigger.get_attribute('aria-expanded') != 'true':
        trigger.click()
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(item.get_by_role('region')).to_be_visible()
    return item


def choose_quality(page, value):
    label = {'auto': '自動', 'light': '軽量', 'full': '立体'}[value]
    control = page.get_by_role('combobox', name='ガラス効果')
    initial = control.element_handle()
    control.click()
    page.get_by_role('option', name=label, exact=True).click()
    # A quality change remounts the optical tree on the next frame.
    # Check focus on the replacement, not the outgoing control.
    initial.wait_for_element_state('hidden')
    expect(page.locator('#vf-glass-quality')).to_have_value(value)
    expect(control).to_be_focused()
    expect(control).to_contain_text(label)
