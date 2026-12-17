# webcompiler Ruby prelude.
# Bridges $stdout, $stderr and $stdin to the page. Input is asked for while the
# program runs: each read parks the program on a promise the page resolves when
# a line arrives, which is why this works on every host without any special
# headers.
require 'js'

module WebCompiler
  # Writes go to a JS string the page drains and prints.
  class Stream
    def initialize(name)
      @name = name
      @buf = +''
    end

    def write(*args)
      args.each { |a| @buf << a.to_s }
      flush
      args.sum { |a| a.to_s.bytesize }
    end

    def <<(obj)
      write(obj)
      self
    end

    def print(*args)
      write(*args)
      nil
    end

    def puts(*args)
      return write("\n") if args.empty?
      args.each do |a|
        if a.is_a?(Array)
          a.each { |v| puts(v) }
        elsif a.nil?
          write("\n")
        else
          s = a.to_s
          write(s.end_with?("\n") ? s : s + "\n")
        end
      end
      nil
    end

    def printf(fmt, *args)
      write(format(fmt, *args))
      nil
    end

    # Append rather than assign: the page drains this string on its own timer,
    # and Ruby's JS calls are synchronous, so a read-modify-write here cannot
    # interleave with that drain.
    def flush
      return self if @buf.empty?
      existing = JS.global[@name]
      base = existing.nil? ? '' : existing.to_s
      base = '' if base == 'undefined'
      JS.global[@name] = base + @buf
      @buf = +''
      self
    end

    def sync; true; end
    def sync=(v); v; end
    def tty?; false; end
    def fileno; @name == :__wcOut ? 1 : 2; end
  end

  # Reads park the program until the page resolves the promise.
  class Stdin
    def gets(*args)
      JS.global[:__wcWaiting] = true
      value = JS.global[:__wcInput].await
      JS.global[:__wcWaiting] = false
      return nil if value.nil?
      line = value.to_s
      return nil if line == "\u0000webcompiler-eof"
      line.empty? ? nil : line
    end

    def readline(*args)
      line = gets
      raise EOFError, 'end of file reached' if line.nil?
      line
    end

    def read(length = nil, outbuf = nil)
      if length.nil?
        text = +''
        while (line = gets)
          text << line
        end
        return nil if text.empty? && outbuf.nil?
        outbuf ? outbuf.replace(text) : text
      else
        text = +''
        while text.bytesize < length
          line = gets
          break if line.nil?
          text << line
        end
        return nil if text.empty?
        text = text.byteslice(0, length)
        outbuf ? outbuf.replace(text) : text
      end
    end

    def each_line
      return enum_for(:each_line) unless block_given?
      while (line = gets)
        yield line
      end
      self
    end
    alias each each_line

    def each_char
      return enum_for(:each_char) unless block_given?
      while (line = gets)
        line.each_char { |c| yield c }
      end
      self
    end

    def readlines
      lines = []
      while (line = gets)
        lines << line
      end
      lines
    end

    def eof?; false; end
    def tty?; false; end
    def close; nil; end
  end
end

$stdout = WebCompiler::Stream.new(:__wcOut)
$stderr = WebCompiler::Stream.new(:__wcErr)

Object.send(:remove_const, :STDIN) if defined?(STDIN)
Object.const_set(:STDIN, WebCompiler::Stdin.new)
Object.send(:remove_const, :STDOUT) if defined?(STDOUT)
Object.const_set(:STDOUT, $stdout)
Object.send(:remove_const, :STDERR) if defined?(STDERR)
Object.const_set(:STDERR, $stderr)

module Kernel
  def gets(*args); STDIN.gets(*args); end
  def readline(*args); STDIN.readline(*args); end
  def print(*args); $stdout.print(*args); end
  def puts(*args); $stdout.puts(*args); end
  def printf(*args); $stdout.printf(*args); end
  def p(*args)
    args.each { |a| $stdout.puts(a.inspect) }
    args.length == 1 ? args.first : args
  end
end
